/**
 * Tries the bill scan on the running server, as a real account, and prints
 * what the app would get and what it cost. Nothing is saved but the usual
 * cost log line; it counts as one of that account's scans of the day.
 *
 * On the server (run from /opt/splitx):
 *   A photo you copied into the container:
 *     docker compose cp ./bill.jpg api:/tmp/bill.jpg
 *     docker compose exec api node scripts/try-bill-scan.js <email or username> /tmp/bill.jpg
 *   A photo already online (https link):
 *     docker compose exec api node scripts/try-bill-scan.js <email or username> https://...
 *   No photo given: the newest receipt photo saved on that account's Just me
 *   expenses is used.
 *
 * Photos stored by this server are read straight from storage: from inside
 * the container, the server's own public address may not be reachable.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
const integrations = require('../src/integrations/store');
const storage = require('../src/storage');
const User = require('../src/models/User');
const PersonalExpense = require('../src/models/PersonalExpense');
const ReceiptScanLog = require('../src/models/ReceiptScanLog');

const USD_TO_INR = Number(process.env.USD_TO_INR || 85);
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.heic': 'image/heic' };
const typeOf = (name) => TYPES[path.extname(name).toLowerCase()] ?? 'image/jpeg';

// A link this server made: R2 files are "<MEDIA_BASE_URL or /media>/<key>",
// local ones ".../uploads/<file>". Null for anything else.
const ownFile = (link) => {
  const base = env.mediaBaseUrl || '/media';
  if (link.startsWith(`${base}/`)) return { provider: 'r2', key: decodeURIComponent(link.slice(base.length + 1)) };
  const media = /\/media\/(.+)$/.exec(link);
  if (media) return { provider: 'r2', key: decodeURIComponent(media[1]) };
  const local = /\/uploads\/([^/?#]+)/.exec(link);
  if (local) return { provider: 'local', key: decodeURIComponent(local[1]) };
  return null;
};

const download = async (link) => {
  let res;
  try {
    res = await fetch(link, { signal: AbortSignal.timeout(20 * 1000) });
  } catch (err) {
    const why = err.cause?.code || err.cause?.message || err.message;
    throw new Error(`Could not reach ${new URL(link).host} to download the photo (${why})`);
  }
  if (!res.ok) throw new Error(`Could not download the photo (HTTP ${res.status})`);
  const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
  if (!type.startsWith('image/')) throw new Error(`That link is not a picture (${type})`);
  return { bytes: Buffer.from(await res.arrayBuffer()), type, name: 'bill.jpg' };
};

const photoFrom = async (where) => {
  const own = ownFile(where);
  if (own) {
    const bytes = await storage.read(own.key, own.provider);
    return { bytes, type: typeOf(own.key), name: path.basename(own.key) };
  }
  if (/^https:\/\//i.test(where)) return download(where);
  if (!fs.existsSync(where)) throw new Error(`No file at ${where}. Copy it into the container with docker compose cp first.`);
  return { bytes: fs.readFileSync(where), type: typeOf(where), name: path.basename(where) };
};

(async () => {
  const [who, where] = process.argv.slice(2);
  if (!who) {
    console.log('Usage: node scripts/try-bill-scan.js <email or username> [photo file or https link]');
    process.exit(1);
  }
  await mongoose.connect(env.mongoUri);
  try {
    // The storage keys saved in the admin panel.
    await integrations.refresh();

    const login = who.trim().toLowerCase();
    const user = await User.findOne({ $or: [{ email: login }, { username: login }], deletedAt: { $exists: false } })
      .select('_id name')
      .lean();
    if (!user) throw new Error(`No account with email or username "${who}"`);
    console.log(`As: ${user.name}`);

    let source = where;
    if (!source) {
      const latest = await PersonalExpense.findOne({ owner: user._id, receipt: { $type: 'string', $ne: '' } })
        .sort({ createdAt: -1 })
        .select('receipt description')
        .lean();
      if (!latest) throw new Error(`${user.name} has no receipt photo saved. Give a photo file or an https link.`);
      source = latest.receipt;
      console.log(`Photo: the receipt of "${latest.description}"`);
    }
    const photo = await photoFrom(source);

    const form = new FormData();
    form.append('photo', new Blob([photo.bytes], { type: photo.type }), photo.name);
    // A short-lived session for this one call, made here on the server.
    const token = jwt.sign({ sub: String(user._id) }, env.jwtSecret, { expiresIn: '5m' });
    const started = new Date();
    const res = await fetch(`http://127.0.0.1:${env.port}/api/v1/expenses/receipt/scan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const json = await res.json().catch(() => null);
    console.log(`HTTP ${res.status} in ${Date.now() - started.getTime()} ms`);
    console.log(JSON.stringify(json, null, 2));

    const log = await ReceiptScanLog.findOne({ user: user._id, createdAt: { $gte: started } }).sort({ createdAt: -1 }).lean();
    if (log) {
      console.log(
        `Cost: Rs ${((log.usd ?? 0) * USD_TO_INR).toFixed(4)} ($${log.usd ?? 0}, ` +
          `${log.inputTokens ?? 0}/${log.outputTokens ?? 0} tokens, ${log.model ?? '-'})`
      );
    }
  } catch (err) {
    console.log(`Stopped: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
