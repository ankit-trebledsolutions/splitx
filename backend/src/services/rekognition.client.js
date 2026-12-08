const crypto = require('crypto');
const integrations = require('../integrations/store');
const { FaceServiceError } = require('./faceService.client');

/**
 * Face Scan through Amazon Rekognition (Dec 2026), in place of our own face
 * service when its keys are in the admin panel (Third-Party APIs, "Amazon
 * Rekognition"). Without them, the old service keeps working.
 *
 * Each group has its own face collection in AWS ("daizo-group-<group id>"), so
 * a scan can only ever find faces from that group. A photo's faces are added
 * with the photo's id as ExternalImageId; AWS keeps a face's numbers, never
 * the photo. Deleting a photo deletes its faces there; deleting a group
 * deletes its collection.
 *
 * Calls used: CreateCollection, DeleteCollection, ListCollections, IndexFaces,
 * DeleteFaces, DetectFaces, SearchFacesByImage. Errors come out as the face
 * service's FaceServiceError ('unavailable' or 'unreadable'), so the worker
 * and the scan treat both engines alike.
 */

const MODEL = 'aws-rekognition';
// AWS takes images up to 5 MB, JPEG or PNG. Photos are sent as JPEG at most
// this many pixels on the long side: big enough for faces at the back of a
// group photo, well under 5 MB.
const MAX_SIDE = 1920;
const TIMEOUT_MS = 20000;

const DEFAULTS = { region: 'ap-south-1', matchThreshold: 90 };

const config = () => {
  const values = integrations.rekognition();
  const threshold = Number(values.matchThreshold);
  return {
    accessKeyId: String(values.accessKeyId || '').trim(),
    secretAccessKey: String(values.secretAccessKey || '').trim(),
    region: String(values.region || DEFAULTS.region).trim(),
    // Percent, as AWS has it: 90 = "90% sure it is the same person".
    matchThreshold: Number.isFinite(threshold) && threshold >= 50 && threshold <= 99.9 ? threshold : DEFAULTS.matchThreshold,
  };
};

const isConfigured = () => {
  const { accessKeyId, secretAccessKey } = config();
  return Boolean(accessKeyId && secretAccessKey);
};

const collectionOf = (groupId) => `daizo-group-${groupId}`;

// --- The ways out of this process (tests replace them) --------------------------

const clients = new Map();
const clientFor = ({ accessKeyId, secretAccessKey, region }) => {
  const id = crypto.createHash('sha256').update(`${accessKeyId}\n${secretAccessKey}\n${region}`).digest('hex').slice(0, 16);
  if (!clients.has(id)) {
    if (clients.size >= 3) clients.clear();
    const { RekognitionClient } = require('@aws-sdk/client-rekognition');
    clients.set(
      id,
      new RekognitionClient({
        region,
        credentials: { accessKeyId, secretAccessKey },
        maxAttempts: 2,
        requestHandler: { requestTimeout: TIMEOUT_MS },
      })
    );
  }
  return clients.get(id);
};

const sharp = () => require('sharp');

const outside = {
  // name: the command's name without "Command", e.g. 'IndexFaces'.
  send:
    process.env.NODE_ENV === 'test'
      ? () => {
          throw new Error('No outside calls in tests: mock rekognition.outside.send');
        }
      : async (settings, name, input) => {
          const commands = require('@aws-sdk/client-rekognition');
          return clientFor(settings).send(new commands[`${name}Command`](input));
        },

  // The photo the right way up, as JPEG, at most MAX_SIDE on the long side.
  prepare: async (buffer) => {
    const { data, info } = await sharp()(buffer, { failOn: 'none' })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer({ resolveWithObject: true });
    return { bytes: data, width: info.width, height: info.height };
  },

  // One face out of a prepared picture, with room around it, at least 400
  // pixels across so AWS sees enough of it.
  crop: async (prepared, box) => {
    const [x1, y1, x2, y2] = box;
    const w = (x2 - x1) * prepared.width;
    const h = (y2 - y1) * prepared.height;
    const left = Math.max(0, Math.floor(x1 * prepared.width - w * 0.4));
    const top = Math.max(0, Math.floor(y1 * prepared.height - h * 0.4));
    const width = Math.min(prepared.width - left, Math.ceil(w * 1.8));
    const height = Math.min(prepared.height - top, Math.ceil(h * 1.8));
    let image = sharp()(prepared.bytes).extract({ left, top, width: Math.max(1, width), height: Math.max(1, height) });
    if (Math.max(width, height) < 400) image = image.resize({ width: 400, height: 400, fit: 'inside' });
    return image.jpeg({ quality: 90 }).toBuffer();
  },
};

// --- Errors -----------------------------------------------------------------------

const UNREADABLE = new Set(['InvalidImageFormatException', 'ImageTooLargeException']);

const asFaceError = (err, what) => {
  if (err instanceof FaceServiceError) return err;
  const name = err?.name || 'Error';
  const reason = UNREADABLE.has(name) ? 'unreadable' : 'unavailable';
  return new FaceServiceError(`Amazon Rekognition ${what}: ${name}: ${String(err?.message || '').slice(0, 200)}`, reason);
};

const prepareOrRefuse = async (buffer) => {
  try {
    return await outside.prepare(buffer);
  } catch (err) {
    throw new FaceServiceError(`The picture could not be read: ${err.message}`, 'unreadable');
  }
};

// A box as Face Scan keeps it: x1, y1, x2, y2 as fractions, inside 0..1. AWS
// gives a face cut by the edge a negative Left or Top: the part inside stays.
const clamp = (n) => Math.min(1, Math.max(0, Number(n) || 0));
const boxOf = (bb = {}) => {
  const left = Number(bb.Left) || 0;
  const top = Number(bb.Top) || 0;
  return [clamp(left), clamp(top), clamp(left + (Number(bb.Width) || 0)), clamp(top + (Number(bb.Height) || 0))];
};
const areaOf = ([x1, y1, x2, y2]) => (x2 - x1) * (y2 - y1);

// --- Collections -------------------------------------------------------------------

const ensureCollection = async (settings, groupId) => {
  try {
    await outside.send(settings, 'CreateCollection', { CollectionId: collectionOf(groupId) });
  } catch (err) {
    if (err?.name !== 'ResourceAlreadyExistsException') throw err;
  }
};

/**
 * Adds the faces in one photo to its group's collection. Resolves to
 * { model, faces: [{ faceId, box, score }] }, largest first.
 */
const indexPhoto = async ({ groupId, photoId, buffer, limit = 30 }) => {
  const settings = config();
  if (!settings.accessKeyId) throw new FaceServiceError('Amazon Rekognition is not set up', 'unavailable');
  const prepared = await prepareOrRefuse(buffer);
  const input = {
    CollectionId: collectionOf(groupId),
    Image: { Bytes: prepared.bytes },
    ExternalImageId: String(photoId),
    MaxFaces: limit,
    QualityFilter: 'AUTO',
    DetectionAttributes: [],
  };
  let answer;
  try {
    try {
      answer = await outside.send(settings, 'IndexFaces', input);
    } catch (err) {
      // The group's first photo: its collection is made on the way.
      if (err?.name !== 'ResourceNotFoundException') throw err;
      await ensureCollection(settings, groupId);
      answer = await outside.send(settings, 'IndexFaces', input);
    }
  } catch (err) {
    throw asFaceError(err, 'could not add the faces');
  }
  const faces = (answer?.FaceRecords ?? [])
    .filter((record) => record?.Face?.FaceId)
    .map((record) => ({
      faceId: record.Face.FaceId,
      box: boxOf(record.Face.BoundingBox),
      score: clamp((Number(record.Face.Confidence) || 0) / 100),
    }))
    .sort((a, b) => areaOf(b.box) - areaOf(a.box));
  return { model: MODEL, faces };
};

/**
 * The faces in a picture someone scans, and for each one the photos in the
 * group showing the same person: { width, height, faces: [{ box, matches:
 * [{ photoId, similarity (0..1) }] }], threshold (0..1) }. One DetectFaces,
 * then one SearchFacesByImage per face (at most `limit`).
 */
const searchPicture = async ({ groupId, buffer, limit = 6 }) => {
  const settings = config();
  if (!settings.accessKeyId) throw new FaceServiceError('Amazon Rekognition is not set up', 'unavailable');
  const prepared = await prepareOrRefuse(buffer);

  let detected;
  try {
    detected = await outside.send(settings, 'DetectFaces', { Image: { Bytes: prepared.bytes }, Attributes: ['DEFAULT'] });
  } catch (err) {
    throw asFaceError(err, 'could not look for faces');
  }
  const boxes = (detected?.FaceDetails ?? [])
    .map((face) => boxOf(face.BoundingBox))
    .filter((box) => areaOf(box) > 0)
    .sort((a, b) => areaOf(b) - areaOf(a))
    .slice(0, limit);

  const faces = [];
  for (const box of boxes) {
    let bytes;
    try {
      // eslint-disable-next-line no-await-in-loop
      bytes = await outside.crop(prepared, box);
    } catch (err) {
      throw new FaceServiceError(`The picture could not be cut: ${err.message}`, 'unreadable');
    }
    let answer = null;
    try {
      // eslint-disable-next-line no-await-in-loop
      answer = await outside.send(settings, 'SearchFacesByImage', {
        CollectionId: collectionOf(groupId),
        Image: { Bytes: bytes },
        MaxFaces: 1000,
        FaceMatchThreshold: settings.matchThreshold,
        QualityFilter: 'NONE',
      });
    } catch (err) {
      // No collection yet: nothing in the group has been scanned. No face AWS
      // can use in the cut-out: nothing to find for that face.
      if (err?.name !== 'ResourceNotFoundException' && err?.name !== 'InvalidParameterException') {
        throw asFaceError(err, 'could not search');
      }
    }
    const best = new Map();
    for (const match of answer?.FaceMatches ?? []) {
      const photoId = match?.Face?.ExternalImageId;
      const similarity = clamp((Number(match?.Similarity) || 0) / 100);
      if (photoId && similarity > (best.get(photoId) ?? -1)) best.set(photoId, similarity);
    }
    faces.push({ box, matches: [...best].map(([photoId, similarity]) => ({ photoId, similarity })) });
  }
  return { width: prepared.width, height: prepared.height, faces, threshold: settings.matchThreshold / 100 };
};

/**
 * Forgets faces in AWS: rows of { group, awsFaceId }. Best effort: a face
 * that cannot be deleted now (keys removed, AWS down) is logged, and the rows
 * here go regardless.
 */
const forgetFaces = async (rows) => {
  const byGroup = new Map();
  for (const row of rows) {
    if (!row?.awsFaceId) continue;
    const key = String(row.group);
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(row.awsFaceId);
  }
  if (!byGroup.size) return;
  const settings = config();
  if (!settings.accessKeyId) {
    console.warn(`[face-scan] ${rows.length} face(s) left in Amazon Rekognition: its keys are no longer set`);
    return;
  }
  for (const [groupId, faceIds] of byGroup) {
    for (let i = 0; i < faceIds.length; i += 4096) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await outside.send(settings, 'DeleteFaces', { CollectionId: collectionOf(groupId), FaceIds: faceIds.slice(i, i + 4096) });
      } catch (err) {
        if (err?.name !== 'ResourceNotFoundException') {
          console.error(`[face-scan] could not delete faces in Amazon Rekognition for group ${groupId}:`, err.message);
        }
      }
    }
  }
};

// A deleted group's whole collection. Best effort, like forgetFaces.
const forgetGroup = async (groupId) => {
  const settings = config();
  if (!settings.accessKeyId) return;
  try {
    await outside.send(settings, 'DeleteCollection', { CollectionId: collectionOf(groupId) });
  } catch (err) {
    if (err?.name !== 'ResourceNotFoundException') {
      console.error(`[face-scan] could not delete the Amazon Rekognition collection of group ${groupId}:`, err.message);
    }
  }
};

module.exports = {
  MODEL,
  outside,
  config,
  isConfigured,
  collectionOf,
  boxOf,
  indexPhoto,
  searchPicture,
  forgetFaces,
  forgetGroup,
};
