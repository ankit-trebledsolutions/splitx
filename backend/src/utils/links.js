/**
 * Finding web links in a chat message, by the same rules the app uses to make
 * them tappable (mobile/src/utils/links.js), so the preview card is always for
 * a link the reader can see underlined.
 *
 * A link is http(s)://..., www...., or a bare name with a well-known ending
 * ("daizo.in", "goa.gov.in/visa"). Commas, full stops and brackets that end a
 * sentence are not part of it.
 */

const TLDS = [
  'com', 'in', 'org', 'net', 'io', 'co', 'app', 'dev', 'me', 'ai', 'edu', 'gov', 'info', 'biz',
  'travel', 'tv', 'uk', 'us', 'xyz', 'link', 'ly', 'gl', 'to', 'be', 'site', 'online', 'store',
  'shop', 'blog', 'news', 'live', 'tech', 'page',
].join('|');

// Scheme or www. links, then bare names. Kept in step with the app's copy.
const LINK = new RegExp(
  [
    '(?:https?:\\/\\/|www\\.)[^\\s<>"\']+',
    `(?<![\\w@.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${TLDS})(?![\\w-])(?:[/?#][^\\s<>"']*)?`,
  ].join('|'),
  'gi'
);

const CLOSERS = { ')': '(', ']': '[', '}': '{' };

// "see (www.x.com)." -> "www.x.com": trailing punctuation belongs to the sentence.
const trimEnd = (raw) => {
  let link = raw;
  for (;;) {
    const last = link.slice(-1);
    if (/[.,;:!?'"*]/.test(last)) {
      link = link.slice(0, -1);
      continue;
    }
    const opener = CLOSERS[last];
    if (opener) {
      const opens = link.split(opener).length - 1;
      const closes = link.split(last).length - 1;
      if (closes > opens) {
        link = link.slice(0, -1);
        continue;
      }
    }
    return link;
  }
};

// The address to open for what was written: a scheme is added when missing.
const toUrl = (written) => (/^https?:\/\//i.test(written) ? written : `https://${written}`);

// Every web link in the text, in order: [{ text, url, start, end }].
const findLinks = (text) => {
  if (typeof text !== 'string' || !text) return [];
  const links = [];
  for (const match of text.matchAll(LINK)) {
    const written = trimEnd(match[0]);
    if (!written || /^(https?:\/\/|www\.)$/i.test(written)) continue;
    links.push({ text: written, url: toUrl(written), start: match.index, end: match.index + written.length });
  }
  return links;
};

// GIFs from the picker travel as a GIPHY link (see the app's utils/gif.js):
// they are drawn as the GIF itself and get no card.
const isGiphy = (url) => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'giphy.com' || host.endsWith('.giphy.com');
  } catch {
    return false;
  }
};

// The link a message's preview card is for: its first web link, never a GIF.
const previewLinkOf = (text) => {
  const [first] = findLinks(text);
  if (!first || isGiphy(first.url)) return null;
  return first.url;
};

module.exports = { findLinks, previewLinkOf, isGiphy, toUrl };
