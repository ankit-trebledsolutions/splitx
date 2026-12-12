require('../testkit/safeEnv');

/**
 * Profile photos (Dec 2026): PUT and DELETE /users/me/avatar. The photo is
 * cropped square, shrunk and saved as a JPEG with no camera data; the old one
 * is deleted when it is replaced or removed, and with the account. Members
 * of a group see it; nobody sees where it is stored.
 *
 * Storage is a stand-in that keeps the files in memory. Needs MongoDB on
 * 127.0.0.1:27017 (skipped otherwise).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const storage = require('../src/storage');
const accountDeletion = require('../src/services/accountDeletion.service');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_avatar';
let db = false;
let server;
let base;

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });

let stored;
let removed;
const saved = {};
const stub = () => {
  stored = new Map();
  removed = [];
  saved.upload = storage.upload;
  saved.remove = storage.remove;
  let n = 0;
  storage.upload = async (file, { folder }) => {
    n += 1;
    const key = `${folder}/test-${n}-${file.originalname}`;
    stored.set(key, file);
    return { url: `/media/${key}`, thumbUrl: `/media/${key}`, key, provider: 'local' };
  };
  storage.remove = async (key, provider) => {
    removed.push(`${provider}:${key}`);
    stored.delete(key);
  };
};
const unstub = () => {
  storage.upload = saved.upload;
  storage.remove = saved.remove;
};

const withDb = (name, run) =>
  test(name, async (t) => {
    if (!db) {
      t.skip('no MongoDB on 127.0.0.1:27017');
      return;
    }
    stub();
    try {
      await run(t);
    } finally {
      unstub();
    }
  });

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    db = true;
  } catch (err) {
    console.log(`avatar database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
  }
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server?.close();
  if (db) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

let n = 0;
const makeUser = (name) => {
  n += 1;
  return User.create({ name, email: `avatar${n}@example.test`, password: 'Passw0rd!x', emailVerified: true });
};

// A 1200 x 800 photo that says where it was taken.
const photo = () =>
  sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 80, b: 40 } } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Make: 'TestPhone', Model: 'X1' } } })
    .toBuffer();

const upload = async (userId, buffer, type = 'image/jpeg', name = 'me.jpg') => {
  const form = new FormData();
  if (buffer) form.append('photo', new Blob([buffer], { type }), name);
  const res = await fetch(`${base}/api/v1/users/me/avatar`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${sign(userId)}` },
    body: form,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

withDb('a photo is cropped square, shrunk, stripped of camera data and shown to group members', async () => {
  const asha = await makeUser('Asha');
  const ben = await makeUser('Ben');
  const group = await Group.create({ name: 'Goa', createdBy: asha._id, admin: asha._id, members: [asha._id, ben._id] });

  const res = await upload(asha._id, await photo());
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { user } = res.body.data;
  assert.match(user.avatar, /^\/media\/avatars\/test-\d+-avatar\.jpg$/);
  assert.equal(user.avatarFile, undefined, 'where it is stored is never sent');
  assert.equal(user.email, asha.email, 'your own view');

  const [file] = [...stored.values()];
  assert.equal(file.mimetype, 'image/jpeg');
  const meta = await sharp(file.buffer).metadata();
  // 1200 x 800 becomes the 800 x 800 middle: cropped, never blown up.
  assert.equal(meta.width, 800);
  assert.equal(meta.height, 800);
  assert.equal(meta.exif, undefined);

  // Ben sees it with Asha's name, and nothing else of hers.
  const seen = await fetch(`${base}/api/v1/groups/${group._id}`, { headers: { Authorization: `Bearer ${sign(ben._id)}` } }).then((r) => r.json());
  const member = seen.data.group.members.find((m) => m._id === String(asha._id));
  assert.equal(member.avatar, user.avatar);
  assert.equal(member.email, undefined);
  assert.equal(member.avatarFile, undefined);
});

withDb('a big photo is kept at 1080 pixels and a small one is never enlarged', async () => {
  const asha = await makeUser('Asha');
  const sizeOf = async (width, height) => {
    stored.clear();
    const buffer = await sharp({ create: { width, height, channels: 3, background: { r: 20, g: 120, b: 200 } } }).jpeg().toBuffer();
    const res = await upload(asha._id, buffer);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const [file] = [...stored.values()];
    const meta = await sharp(file.buffer).metadata();
    return [meta.width, meta.height];
  };
  assert.deepEqual(await sizeOf(3000, 2000), [1080, 1080]);
  assert.deepEqual(await sizeOf(1080, 1500), [1080, 1080]);
  assert.deepEqual(await sizeOf(300, 200), [200, 200]);
});

withDb('a new photo replaces the old one, and removing it deletes the file', async () => {
  const asha = await makeUser('Asha');
  const first = await upload(asha._id, await photo());
  const second = await upload(asha._id, await photo());
  assert.notEqual(second.body.data.user.avatar, first.body.data.user.avatar);
  assert.equal(removed.length, 1);
  assert.equal(removed[0], `local:${first.body.data.user.avatar.replace('/media/', '')}`);

  const res = await fetch(`${base}/api/v1/users/me/avatar`, { method: 'DELETE', headers: { Authorization: `Bearer ${sign(asha._id)}` } });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.data.user.avatar, null);
  assert.equal(removed.length, 2);
  assert.equal(stored.size, 0);
});

withDb('a Google picture is replaced without trying to delete it, and anything that is not a photo is refused', async () => {
  const asha = await makeUser('Asha');
  await User.updateOne({ _id: asha._id }, { $set: { avatar: 'https://lh3.googleusercontent.com/a/photo' } });
  const res = await upload(asha._id, await photo());
  assert.equal(res.status, 200);
  assert.equal(removed.length, 0);

  const text = await upload(asha._id, Buffer.from('hello'), 'text/plain', 'a.txt');
  assert.equal(text.status, 400);
  const broken = await upload(asha._id, Buffer.from('not really a jpeg'), 'image/jpeg', 'b.jpg');
  assert.equal(broken.status, 400);
  const none = await upload(asha._id, null);
  assert.equal(none.status, 400);
  assert.equal((await User.findById(asha._id).lean()).avatar, res.body.data.user.avatar);
});

withDb('deleting the account deletes the photo', async () => {
  const asha = await makeUser('Asha');
  const res = await upload(asha._id, await photo());
  await accountDeletion.deleteOwnAccount(asha._id, {});
  assert.deepEqual(removed, [`local:${res.body.data.user.avatar.replace('/media/', '')}`]);
  const gone = await User.findById(asha._id).select('+avatarFile').lean();
  assert.equal(gone.avatar, null);
  assert.equal(gone.avatarFile, undefined);
});
