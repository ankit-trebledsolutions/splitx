const sharp = require('sharp');
const env = require('../config/env');
const LinkPreview = require('../models/LinkPreview');
const storage = require('../storage');
const ApiError = require('../utils/ApiError');
const { fetchSafe, checkUrl } = require('../utils/safeFetch');
const { isGiphy } = require('../utils/links');

/**
 * The card under a chat message that has a link: title, site name, a short
 * description and a picture, as the page describes itself (Open Graph tags).
 *
 *  - YouTube: YouTube's own oEmbed answer (no key needed) and the video's
 *    thumbnail, cut to 16:9.
 *  - Instagram: the post's page. Meta stopped giving thumbnails through its
 *    oEmbed API in November 2025 and points to the page's own tags instead.
 *    Instagram sometimes shows a sign-in page to servers, and then there is
 *    no card; the link still opens.
 *  - Everything else: the page's tags.
 *
 * All fetching goes through utils/safeFetch (public addresses only, short
 * time limit, size limit). Results are kept 7 days (models/LinkPreview).
 */

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const KEEP_FAILED_MS = 60 * 60 * 1000;
const PAGE_BYTES = 512 * 1024;
const IMAGE_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 6000;
// Pictures are shrunk to fit this box before they are stored.
const IMAGE_BOX = 600;
// A picture claiming more pixels than this is not decoded at all.
const MAX_INPUT_PIXELS = 40_000_000;
// Pages fetched at once by this server; more than that waits for the next ask.
const MAX_AT_ONCE = 6;
const IMAGE_FOLDER = 'splix/link-previews';

const refuseInTests = async () => {
  throw new Error('No outside fetches in tests: replace linkPreview.outside.fetch');
};

// Swapped by the tests.
const outside = {
  fetch: env.nodeEnv === 'test' ? refuseInTests : fetchSafe,
};

let running = 0;
const inFlight = new Map();

// ---- Reading a page --------------------------------------------------------

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

const decodeEntities = (text) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });

const clean = (text, max) => {
  const flat = decodeEntities(String(text ?? ''))
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

const attributesOf = (tag) => {
  const attrs = {};
  for (const m of tag.matchAll(/([a-zA-Z_:.-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attrs[m[1].toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? '';
  }
  return attrs;
};

// The page's text, in the character set it declares (UTF-8 when it says nothing usable).
const decodePage = (body, contentType) => {
  const head = body.subarray(0, 4096).toString('latin1');
  const declared =
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ||
    /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ||
    'utf-8';
  try {
    return new TextDecoder(declared.toLowerCase()).decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
};

// Open Graph, Twitter card and plain HTML tags, best first.
const readPage = (html, pageUrl) => {
  const end = html.search(/<\/head\s*>/i);
  const head = end > 0 ? html.slice(0, end) : html.slice(0, 200_000);
  const meta = {};
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = attributesOf(tag);
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content !== undefined && meta[key] === undefined) meta[key] = attrs.content;
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? '';
  const imageRaw = meta['og:image:secure_url'] || meta['og:image'] || meta['og:image:url'] || meta['twitter:image'] || meta['twitter:image:src'] || '';
  let image = '';
  if (imageRaw) {
    try {
      const resolved = new URL(decodeEntities(imageRaw.trim()), pageUrl);
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') image = resolved.toString();
    } catch {
      // A broken picture address: a card without a picture.
    }
  }
  return {
    title: clean(meta['og:title'] || meta['twitter:title'] || titleTag, 300),
    description: clean(meta['og:description'] || meta['twitter:description'] || meta.description || '', 500),
    siteName: clean(meta['og:site_name'] || '', 100),
    image,
  };
};

// ---- Kinds of link ---------------------------------------------------------

const hostOf = (url) => new URL(url).hostname.toLowerCase().replace(/^(www|m|music)\./, '');

// The 11-character video id of a YouTube link, or null.
const youtubeId = (url) => {
  const u = new URL(url);
  const host = hostOf(url);
  let id = null;
  if (host === 'youtu.be') [id] = u.pathname.slice(1).split('/');
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else id = /^\/(?:shorts|live|embed|v)\/([^/?#]+)/.exec(u.pathname)?.[1] ?? null;
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
};

const isInstagram = (url) => {
  const host = hostOf(url);
  return host === 'instagram.com' || host === 'instagr.am';
};

const siteNameFrom = (url) => hostOf(url);

// ---- Pictures --------------------------------------------------------------

// Our own small JPEG of the picture at `imageUrl`, stored like any upload.
// Null when there is none to be had.
const storeImage = async (imageUrl, { crop16x9 = false } = {}) => {
  try {
    const { body } = await outside.fetch(imageUrl, {
      accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
      maxBytes: IMAGE_BYTES,
      timeoutMs: TIMEOUT_MS,
    });
    const pipeline = sharp(body, { failOn: 'none', limitInputPixels: MAX_INPUT_PIXELS, animated: false }).rotate();
    if (crop16x9) pipeline.resize(480, 270, { fit: 'cover' });
    else pipeline.resize(IMAGE_BOX, IMAGE_BOX, { fit: 'inside', withoutEnlargement: true });
    const { data, info } = await pipeline.jpeg({ quality: 75, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    if (info.width < 16 || info.height < 16) return null; // tracking pixels and spacers
    const stored = await storage.upload(
      { buffer: data, mimetype: 'image/jpeg', originalname: 'preview.jpg', size: data.length },
      { folder: IMAGE_FOLDER }
    );
    return { image: stored.url, imageWidth: info.width, imageHeight: info.height };
  } catch {
    return null;
  }
};

// ---- Building a card -------------------------------------------------------

const fetchPage = async (url) => {
  const page = await outside.fetch(url, {
    accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
    maxBytes: PAGE_BYTES,
    truncate: true,
    timeoutMs: TIMEOUT_MS,
  });
  if (!/html|xml/i.test(page.contentType)) return { finalUrl: page.url, title: '', description: '', siteName: '', image: '' };
  return { finalUrl: page.url, ...readPage(decodePage(page.body, page.contentType), page.url) };
};

const youtubeCard = async (url, id) => {
  let title = '';
  let author = '';
  try {
    const { body } = await outside.fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`,
      { accept: 'application/json', maxBytes: 64 * 1024, timeoutMs: TIMEOUT_MS }
    );
    const data = JSON.parse(body.toString('utf8'));
    title = clean(data.title, 300);
    author = clean(data.author_name, 100);
  } catch {
    // A private or removed video still gets its picture if there is one.
  }
  const picture = await storeImage(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, { crop16x9: true });
  return { kind: 'youtube', title, description: author, siteName: 'YouTube', ...(picture ?? {}) };
};

const pageCard = async (url, kind) => {
  const page = await fetchPage(url);
  const picture = page.image ? await storeImage(page.image) : null;
  return {
    kind,
    title: page.title,
    description: page.description,
    siteName: page.siteName || (kind === 'instagram' ? 'Instagram' : siteNameFrom(page.finalUrl)),
    ...(picture ?? {}),
  };
};

const build = async (url) => {
  const id = youtubeId(url);
  if (id) return youtubeCard(url, id);
  return pageCard(url, isInstagram(url) ? 'instagram' : 'web');
};

// What the app is sent: the card, or null when there is nothing to show.
const shape = (row) =>
  row && row.ok
    ? {
        url: row.url,
        kind: row.kind,
        title: row.title,
        description: row.description,
        siteName: row.siteName,
        image: row.image,
        imageWidth: row.imageWidth,
        imageHeight: row.imageHeight,
      }
    : null;

// The address as a cache key: checked, without its #part.
const normalize = (raw) => {
  let url;
  try {
    url = checkUrl(/^https?:\/\//i.test(String(raw).trim()) ? String(raw).trim() : `https://${String(raw).trim()}`);
  } catch {
    throw new ApiError(400, 'That link cannot be previewed', { code: 'LINK_NOT_PREVIEWABLE' });
  }
  url.hash = '';
  const text = url.toString();
  if (text.length > 2000) throw new ApiError(400, 'That link is too long', { code: 'LINK_NOT_PREVIEWABLE' });
  return text;
};

const fetchAndKeep = async (url) => {
  let card = null;
  try {
    card = await build(url);
  } catch {
    card = null;
  }
  const ok = Boolean(card && (card.title || card.image));
  const row = {
    url,
    ok,
    kind: card?.kind ?? 'web',
    title: ok ? card.title ?? '' : '',
    description: ok ? card.description ?? '' : '',
    siteName: ok ? card.siteName ?? '' : '',
    image: ok ? card.image ?? '' : '',
    imageWidth: ok ? card.imageWidth ?? 0 : 0,
    imageHeight: ok ? card.imageHeight ?? 0 : 0,
    expiresAt: new Date(Date.now() + (ok ? KEEP_MS : KEEP_FAILED_MS)),
  };
  try {
    await LinkPreview.updateOne({ url }, { $set: row }, { upsert: true });
  } catch (err) {
    // Not kept this time; the card is still good to show.
    console.error('[link-preview] could not keep a preview:', err.message);
  }
  return row;
};

/**
 * The card for `raw` (a link as written in a chat), or null when the page
 * gives nothing to show. Throws 400 LINK_NOT_PREVIEWABLE for anything that is
 * not a public web address, and 503 LINK_PREVIEW_BUSY when this server is
 * already fetching as many pages as it will at once.
 */
const getPreview = async (raw) => {
  const url = normalize(raw);
  if (isGiphy(url)) return null;
  // Tests that set up no stand-in for the web get no cards, and leave no rows.
  if (outside.fetch === refuseInTests) return null;
  const kept = await LinkPreview.findOne({ url, expiresAt: { $gt: new Date() } }).lean();
  if (kept) return shape(kept);

  // The same link asked for twice at once (everyone in a group opening the
  // chat) is fetched once.
  if (inFlight.has(url)) return inFlight.get(url);
  // Not "nothing to show": asked again later, it may well have a card.
  if (running >= MAX_AT_ONCE) {
    throw new ApiError(503, 'Link previews are busy. Try again in a moment.', { code: 'LINK_PREVIEW_BUSY' });
  }
  running += 1;
  const job = fetchAndKeep(url)
    .then(shape)
    .finally(() => {
      running -= 1;
      inFlight.delete(url);
    });
  inFlight.set(url, job);
  return job;
};

module.exports = { getPreview, outside, readPage, youtubeId, normalize, KEEP_MS, KEEP_FAILED_MS };
