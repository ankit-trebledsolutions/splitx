const path = require('path');
const { Worker } = require('worker_threads');
const sharp = require('sharp');

/**
 * iPhones save photos as HEIC, and nothing else on the server reads it:
 * sharp's build reads AVIF only, our face service uses Pillow, and Amazon
 * Rekognition takes JPEG and PNG. So Face Scan turns a HEIC picture into a
 * JPEG before either engine sees it (Rishi, 10 Dec 2026). The decoding is
 * libheif (heic-decode), in a worker thread (heic.worker.js).
 */

// The major brands of HEIC/HEIF files (as heic-decode reads them). AVIF has
// its own, "avif", and sharp reads that already.
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);
// More than any phone photo: a 48 MP iPhone picture is about 49 million pixels.
const MAX_PIXELS = 60_000_000;
// Plenty for one picture; a stuck decode must not hold a worker for ever.
const TIMEOUT_MS = 30 * 1000;
// The JPEG handed on: big enough for both engines (they shrink it further).
const MAX_SIDE = 4096;

const isHeic = (buffer) =>
  Buffer.isBuffer(buffer) &&
  buffer.length >= 12 &&
  buffer.toString('latin1', 4, 8) === 'ftyp' &&
  HEIC_BRANDS.has(buffer.toString('latin1', 8, 12).replace('\0', ' ').trim());

const decodeInWorker = (buffer) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'heic.worker.js'), {
      workerData: { buffer, maxPixels: MAX_PIXELS },
    });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); // eslint-disable-line no-use-before-define
      worker.terminate().catch(() => {});
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('decoding took too long')), TIMEOUT_MS);
    worker.once('message', (answer) =>
      answer.error ? finish(reject, new Error(answer.error)) : finish(resolve, answer)
    );
    worker.once('error', (err) => finish(reject, err));
    worker.once('exit', (code) => finish(reject, new Error(`the decoder stopped (${code})`)));
  });

/**
 * The picture as a JPEG when it is HEIC; anything else comes back as it came.
 * Resolves to { buffer, mimeType }. Throws when a HEIC cannot be decoded.
 */
const asJpegIfHeic = async (buffer, mimeType) => {
  if (!isHeic(buffer)) return { buffer, mimeType };
  const { width, height, data } = await decodeInWorker(buffer);
  const pixels = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const jpeg = await sharp(pixels, { raw: { width, height, channels: 4 } })
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  return { buffer: jpeg, mimeType: 'image/jpeg' };
};

module.exports = { isHeic, asJpegIfHeic };
