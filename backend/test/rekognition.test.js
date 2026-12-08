require('../testkit/safeEnv');

/**
 * Face Scan through Amazon Rekognition (Dec 2026): the engine switch, the
 * worker adding faces to the group's collection, a scan through AWS, faces
 * going with their photos and groups, and the admin panel check.
 *
 * AWS is never reached: rekognition.outside is replaced by a small in-memory
 * AWS, and pictures are JSON ("these people, in these boxes") instead of
 * images, the way the face service tests do it. One test runs the real image
 * preparation (sharp) on a real JPEG. The database tests use a local MongoDB
 * in their own database and are skipped without one.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);

const rekognition = require('../src/services/rekognition.client');
const faceScanService = require('../src/services/faceScan.service');
const faceScanWorker = require('../src/services/faceScan.worker');
const photoService = require('../src/services/photo.service');
const { deleteGroup } = require('../src/services/groupDeletion.service');
const testers = require('../src/integrations/testers');
const storage = require('../src/storage');
const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const Photo = require('../src/models/Photo');
const Face = require('../src/models/Face');

// --- A small AWS -------------------------------------------------------------------

const realOutside = { ...rekognition.outside };
const aws = { collections: new Map(), calls: [], fail: null, nextId: 1 };
const awsError = (name) => Object.assign(new Error(`${name} (fake)`), { name });

// Pictures: { faces: [{ person, box: [x1, y1, x2, y2] }] }, as bytes.
const picture = (faces) => Buffer.from(JSON.stringify({ faces }));
const read = (bytes) => JSON.parse(Buffer.from(bytes).toString('utf8'));
const bb = ([x1, y1, x2, y2]) => ({ Left: x1, Top: y1, Width: x2 - x1, Height: y2 - y1 });
// How alike two people look to the fake: the same person 99.5, a lookalike 85.
const likeness = (a, b) => (a === b ? 99.5 : [a, b].sort().join('+') === 'asha+asha-lookalike' ? 85 : 10);

const fakeSend = async (settings, name, input) => {
  aws.calls.push({ name, input, settings });
  if (aws.fail && aws.fail.when(name)) throw awsError(aws.fail.error);
  const collection = aws.collections.get(input.CollectionId);
  switch (name) {
    case 'ListCollections':
      return { CollectionIds: [...aws.collections.keys()].slice(0, input.MaxResults) };
    case 'CreateCollection':
      if (collection) throw awsError('ResourceAlreadyExistsException');
      aws.collections.set(input.CollectionId, new Map());
      return { StatusCode: 200 };
    case 'DeleteCollection':
      if (!collection) throw awsError('ResourceNotFoundException');
      aws.collections.delete(input.CollectionId);
      return { StatusCode: 200 };
    case 'IndexFaces': {
      if (!collection) throw awsError('ResourceNotFoundException');
      const records = read(input.Image.Bytes).faces.slice(0, input.MaxFaces).map((face) => {
        const FaceId = `face-${aws.nextId++}`;
        collection.set(FaceId, { person: face.person, photoId: input.ExternalImageId });
        return { Face: { FaceId, BoundingBox: bb(face.box), ExternalImageId: input.ExternalImageId, Confidence: 99.9 } };
      });
      return { FaceRecords: records };
    }
    case 'DetectFaces':
      return { FaceDetails: read(input.Image.Bytes).faces.map((face) => ({ BoundingBox: bb(face.box), Confidence: 99 })) };
    case 'SearchFacesByImage': {
      if (!collection) throw awsError('ResourceNotFoundException');
      const [face] = read(input.Image.Bytes).faces;
      if (!face) throw awsError('InvalidParameterException');
      const FaceMatches = [...collection.entries()]
        .map(([FaceId, kept]) => ({ Similarity: likeness(face.person, kept.person), Face: { FaceId, ExternalImageId: kept.photoId } }))
        .filter((match) => match.Similarity >= input.FaceMatchThreshold)
        .slice(0, input.MaxFaces);
      return { FaceMatches };
    }
    case 'DeleteFaces':
      if (!collection) throw awsError('ResourceNotFoundException');
      for (const id of input.FaceIds) collection.delete(id);
      return { DeletedFaces: input.FaceIds };
    default:
      throw new Error(`fake AWS has no ${name}`);
  }
};

rekognition.outside.send = fakeSend;
// The "images" are JSON: prepared as they are, and a crop keeps the one face.
rekognition.outside.prepare = async (buffer) => {
  try {
    read(buffer);
  } catch {
    throw new Error('Input buffer contains unsupported image format');
  }
  return { bytes: buffer, width: 1000, height: 800 };
};
rekognition.outside.crop = async (prepared, box) =>
  picture(read(prepared.bytes).faces.filter((face) => JSON.stringify(face.box) === JSON.stringify(box)));

const KEYS = { accessKeyId: 'AKIAABCDEFGHIJKLMNOP', secretAccessKey: 'x'.repeat(40), region: 'ap-south-1', matchThreshold: 90 };
const withKeys = () => Object.assign(env.rekognition, KEYS);
const withoutKeys = () => Object.assign(env.rekognition, { accessKeyId: '', secretAccessKey: '' });
test.after(() => {
  withoutKeys();
  env.faceScan.serviceUrl = '';
});

// --- Without a database ------------------------------------------------------------

test('the engine: Amazon Rekognition once its keys are set, else our face service, else off', () => {
  withoutKeys();
  env.faceScan.serviceUrl = '';
  assert.equal(faceScanService.engine(), null);
  env.faceScan.serviceUrl = 'http://face:8000';
  assert.equal(faceScanService.engine(), 'opencv');
  withKeys();
  assert.equal(faceScanService.engine(), 'rekognition');
  env.faceScan.serviceUrl = '';
  assert.equal(faceScanService.engine(), 'rekognition');
  assert.equal(rekognition.collectionOf('abc'), 'daizo-group-abc');
});

test('AWS boxes become fractions inside the picture', () => {
  assert.deepEqual(rekognition.boxOf({ Left: 0.1, Top: 0.2, Width: 0.3, Height: 0.4 }).map((n) => Math.round(n * 100)), [10, 20, 40, 60]);
  // A face cut by the left and bottom edges keeps the part inside the picture.
  assert.deepEqual(rekognition.boxOf({ Left: -0.05, Top: 0.9, Width: 0.2, Height: 0.3 }).map((n) => Math.round(n * 100)), [0, 90, 15, 100]);
});

test('a real photo is turned the right way up, made at most 1920 wide, and a face cut out at 400 or more', async () => {
  const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#88aacc' } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const prepared = await realOutside.prepare(big);
  // Orientation 6 is a phone held upright: the picture comes out taller than wide.
  assert.deepEqual([prepared.width, prepared.height], [1280, 1920]);
  assert.equal((await sharp(prepared.bytes).metadata()).format, 'jpeg');
  assert.ok(prepared.bytes.length < 5 * 1024 * 1024);
  const cut = await realOutside.crop(prepared, [0.45, 0.45, 0.5, 0.5]);
  const meta = await sharp(cut).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.ok(Math.max(meta.width, meta.height) >= 400);
  await assert.rejects(realOutside.prepare(Buffer.from('not an image')));
});

test('the panel check lists one collection; a wrong key or a user without Rekognition says so', async () => {
  aws.calls.length = 0;
  const good = await testers.rekognition(KEYS);
  assert.equal(good.ok, true, good.message);
  assert.match(good.message, /ap-south-1/);
  assert.equal(aws.calls[0].name, 'ListCollections');

  aws.fail = { when: () => true, error: 'UnrecognizedClientException' };
  assert.match((await testers.rekognition(KEYS)).message, /does not recognise/);
  aws.fail = { when: () => true, error: 'AccessDeniedException' };
  assert.match((await testers.rekognition(KEYS)).message, /may not use Rekognition/);
  aws.fail = null;
  assert.equal((await testers.rekognition({ accessKeyId: KEYS.accessKeyId })).ok, false);
});

// --- With a database ----------------------------------------------------------------

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_rekognition';
let db = false;
let server;
let alice;
let bob;
let carol;
let group;
const photos = {};

const PICTURES = {
  'beach.jpg': picture([
    { person: 'asha', box: [0.1, 0.1, 0.3, 0.4] },
    { person: 'ben', box: [0.5, 0.1, 0.7, 0.4] },
  ]),
  'dinner.jpg': picture([{ person: 'asha', box: [0.4, 0.2, 0.6, 0.5] }]),
  'sunset.jpg': picture([]),
  'twin.jpg': picture([{ person: 'asha-lookalike', box: [0.3, 0.3, 0.5, 0.6] }]),
};

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
  } catch (err) {
    console.log(`rekognition database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
    return;
  }
  [alice, bob, carol] = await User.create([
    { name: 'Alice', email: 'alice@rek.test', password: 'Passw0rd!x' },
    { name: 'Bob', email: 'bob@rek.test', password: 'Passw0rd!x' },
    { name: 'Carol', email: 'carol@rek.test', password: 'Passw0rd!x' },
  ]);
  group = await Group.create({ name: 'Goa', createdBy: alice._id, admin: alice._id, members: [alice._id, bob._id] });
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
});

test.after(async () => {
  server?.close();
  if (db) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

const withDb = (name, run) =>
  test(name, async (t) => {
    if (!db) {
      t.skip('no MongoDB on 127.0.0.1:27017');
      return;
    }
    t.mock.method(storage, 'read', async (key) => PICTURES[key] ?? Buffer.from('garbage'));
    t.mock.method(storage, 'remove', async () => {});
    await run(t);
  });

const addPhoto = (key, extra = {}) =>
  Photo.create({
    group: group._id,
    emoji: '📷',
    imageUrl: `/uploads/${key}`,
    thumbUrl: `/uploads/${key}`,
    storageProvider: 'local',
    storageKey: key,
    uploadedBy: alice._id,
    ...extra,
  });

const drain = async () => {
  const outcomes = [];
  for (let i = 0; i < 20; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const outcome = await faceScanWorker.runOnce();
    if (outcome === 'idle' || outcome === 'off') break;
    outcomes.push(outcome);
  }
  return outcomes;
};

const scan = async (faces, as = alice) => {
  const form = new FormData();
  form.append('photo', new Blob([picture(faces)], { type: 'image/jpeg' }), 'selfie.jpg');
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/groups/${group._id}/face-scan`, {
    method: 'POST',
    body: form,
    headers: { Authorization: `Bearer ${jwt.sign({ sub: String(as._id) }, env.jwtSecret, { expiresIn: '5m' })}` },
  });
  return { status: res.status, body: await res.json() };
};

withDb('with no engine the worker waits; photos scanned by our own service are scanned again once AWS keys are in', async () => {
  withoutKeys();
  env.faceScan.serviceUrl = '';
  photos.beach = await addPhoto('beach.jpg');
  photos.dinner = await addPhoto('dinner.jpg');
  photos.sunset = await addPhoto('sunset.jpg');
  // Scanned earlier by our own face service: an old-style face row with numbers.
  photos.twin = await addPhoto('twin.jpg', { faceScan: { status: 'done', faces: 1, engine: 'opencv' } });
  await Face.create({ photo: photos.twin._id, group: group._id, box: [0, 0, 1, 1], model: 'sface', embedding: Buffer.alloc(8) });
  assert.equal(await faceScanWorker.runOnce(), 'off');

  withKeys();
  assert.deepEqual(await drain(), ['next', 'next', 'next', 'next']);

  const collection = aws.collections.get(`daizo-group-${group._id}`);
  assert.ok(collection, 'the group got its own collection');
  assert.equal(collection.size, 4); // beach 2, dinner 1, twin 1
  for (const [key, count] of [['beach', 2], ['dinner', 1], ['sunset', 0], ['twin', 1]]) {
    // eslint-disable-next-line no-await-in-loop
    const photo = await Photo.findById(photos[key]._id).lean();
    assert.equal(photo.faceScan.status, 'done', key);
    assert.equal(photo.faceScan.engine, 'rekognition', key);
    assert.equal(photo.faceScan.faces, count, key);
    // eslint-disable-next-line no-await-in-loop
    const rows = await Face.find({ photo: photos[key]._id }).lean();
    assert.equal(rows.length, count, key);
    assert.ok(rows.every((row) => row.model === 'aws-rekognition' && row.awsFaceId && !row.embedding), key);
  }
  const index = aws.calls.find((call) => call.name === 'IndexFaces');
  assert.equal(index.input.QualityFilter, 'AUTO');
  assert.equal(index.input.MaxFaces, faceScanService.INDEX_MAX_FACES);
  assert.ok([...collection.values()].every((face) => Object.values(photos).some((p) => String(p._id) === face.photoId)));
});

withDb('a scan finds the photos a person is in through AWS; a lookalike under 90% is left out', async () => {
  aws.calls.length = 0;
  const { status, body } = await scan([{ person: 'asha', box: [0.2, 0.2, 0.6, 0.7] }]);
  assert.equal(status, 200, JSON.stringify(body));
  const { faces, threshold } = body.data;
  assert.equal(threshold, 0.9);
  assert.equal(faces.length, 1);
  const found = faces[0].matches.map((match) => match.photo._id).sort();
  assert.deepEqual(found, [String(photos.beach._id), String(photos.dinner._id)].sort());
  assert.ok(faces[0].matches.every((match) => match.similarity === 0.995));
  const searched = aws.calls.filter((call) => call.name === 'SearchFacesByImage');
  assert.equal(searched.length, 1);
  assert.equal(searched[0].input.CollectionId, `daizo-group-${group._id}`);
  assert.equal(searched[0].input.FaceMatchThreshold, 90);

  // Two faces in the picture: each gets its own matches.
  const two = await scan([
    { person: 'ben', box: [0.05, 0.1, 0.25, 0.4] },
    { person: 'zed', box: [0.5, 0.1, 0.6, 0.2] },
  ]);
  assert.equal(two.body.data.faces.length, 2);
  assert.deepEqual(two.body.data.faces[0].matches.map((m) => m.photo._id), [String(photos.beach._id)]);
  assert.deepEqual(two.body.data.faces[1].matches, []);
});

withDb('refusals: nobody in the picture, an unreadable one, an outsider, AWS down', async () => {
  const nobody = await scan([]);
  assert.equal(nobody.status, 422);
  assert.equal(nobody.body.code, 'FACE_NOT_FOUND');

  const outsider = await scan([{ person: 'asha', box: [0, 0, 1, 1] }], carol);
  assert.equal(outsider.status, 403);

  aws.fail = { when: (name) => name === 'DetectFaces', error: 'ThrottlingException' };
  const down = await scan([{ person: 'asha', box: [0, 0, 1, 1] }]);
  assert.equal(down.status, 503);
  assert.equal(down.body.code, 'FACE_SCAN_UNAVAILABLE');
  aws.fail = { when: (name) => name === 'DetectFaces', error: 'InvalidImageFormatException' };
  const unreadable = await scan([{ person: 'asha', box: [0, 0, 1, 1] }]);
  assert.equal(unreadable.status, 422);
  assert.equal(unreadable.body.code, 'FACE_SCAN_UNREADABLE');
  aws.fail = null;

  // The worker: AWS down puts the photo back with its attempt given back.
  const late = await addPhoto('dinner.jpg');
  aws.fail = { when: (name) => name === 'IndexFaces', error: 'ProvisionedThroughputExceededException' };
  assert.equal(await faceScanWorker.runOnce(), 'wait');
  const back = await Photo.findById(late._id).lean();
  assert.equal(back.faceScan.status, 'pending');
  assert.equal(back.faceScan.attempts, 0);
  aws.fail = null;
  assert.deepEqual(await drain(), ['next']);
  photos.late = late;
});

withDb('a photo scanned again is in AWS once; deleting photos and the group deletes their faces in AWS', async () => {
  const collection = () => aws.collections.get(`daizo-group-${group._id}`);
  const before = collection().size;
  await Photo.updateOne({ _id: photos.dinner._id }, { $set: { 'faceScan.status': 'pending' } });
  assert.deepEqual(await drain(), ['next']);
  assert.equal(collection().size, before, 'the old face was deleted when the photo was scanned again');

  const dinnerFaces = await Face.find({ photo: photos.dinner._id }).lean();
  await photoService.deletePhoto(photos.dinner._id, alice._id);
  assert.equal(collection().size, before - 1);
  assert.ok(dinnerFaces.every((row) => !collection().has(row.awsFaceId)));
  assert.equal(await Face.countDocuments({ photo: photos.dinner._id }), 0);

  await deleteGroup(group._id, alice._id);
  assert.equal(collection(), undefined, 'the collection went with the group');
  assert.equal(await Face.countDocuments({ group: group._id }), 0);
});
