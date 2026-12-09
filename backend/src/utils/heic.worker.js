const { parentPort, workerData } = require('worker_threads');
const decode = require('heic-decode');

/**
 * Decodes one HEIC picture to RGBA pixels, in a worker thread: libheif does
 * the work synchronously and would otherwise hold up every other request for
 * a second or more. Started by utils/heic.js, one picture per worker.
 */
const run = async () => {
  const images = await decode.all({ buffer: workerData.buffer });
  try {
    const first = images[0];
    if (first.width * first.height > workerData.maxPixels) {
      throw new Error(`the picture is too large (${first.width} x ${first.height})`);
    }
    const { width, height, data } = await first.decode();
    parentPort.postMessage({ width, height, data });
  } finally {
    images.dispose();
  }
};

run().catch((err) => parentPort.postMessage({ error: String(err?.message || err) }));
