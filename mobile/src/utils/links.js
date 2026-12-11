/**
 * Finding what can be tapped in a chat message: web links, email addresses
 * and phone numbers. Web links follow the same rules as the server's copy
 * (backend/src/utils/links.js), which picks the link a preview card is for:
 * http(s)://..., www...., or a bare name with a well-known ending
 * ("daizo.in", "goa.gov.in/visa"). Full stops, commas and brackets that end a
 * sentence are not part of a link.
 *
 * Phone numbers: a leading + and 8 to 15 digits, or 10 to 12 digits, with
 * single spaces or dashes between. Dates ("2026-12-11"), times and prices are
 * too short to be taken for one.
 */

const TLDS = [
  'com', 'in', 'org', 'net', 'io', 'co', 'app', 'dev', 'me', 'ai', 'edu', 'gov', 'info', 'biz',
  'travel', 'tv', 'uk', 'us', 'xyz', 'link', 'ly', 'gl', 'to', 'be', 'site', 'online', 'store',
  'shop', 'blog', 'news', 'live', 'tech', 'page',
].join('|');

const EMAIL = "[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}";
const WEB = [
  '(?:https?:\\/\\/|www\\.)[^\\s<>"\']+',
  `(?<![\\w@.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${TLDS})(?![\\w-])(?:[/?#][^\\s<>"']*)?`,
].join('|');
const PHONE = '(?<![\\w+])(?:\\+\\d(?:[ -]?\\d){7,14}|\\d(?:[ -]?\\d){9,11})(?![\\w])';

// One pass, so a number inside a link stays part of the link.
const ANYTHING = new RegExp(`(${EMAIL})|(${WEB})|(${PHONE})`, 'gi');

const CLOSERS = { ')': '(', ']': '[', '}': '{' };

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

const webUrl = (written) => (/^https?:\/\//i.test(written) ? written : `https://${written}`);

/**
 * The text cut into parts: { kind: 'text' | 'web' | 'email' | 'phone', text,
 * href }. `href` is what opens it: the web address, mailto: or tel:.
 */
export const splitLinks = (text) => {
  if (typeof text !== 'string' || !text) return [];
  const parts = [];
  let at = 0;
  for (const match of text.matchAll(ANYTHING)) {
    const [whole, email, web] = match;
    let written = whole;
    let kind;
    let href;
    if (email) {
      kind = 'email';
      href = `mailto:${email}`;
    } else if (web) {
      written = trimEnd(web);
      if (!written || /^(https?:\/\/|www\.)$/i.test(written)) continue;
      kind = 'web';
      href = webUrl(written);
    } else {
      kind = 'phone';
      href = `tel:${whole.replace(/[ -]/g, '')}`;
    }
    if (match.index > at) parts.push({ kind: 'text', text: text.slice(at, match.index) });
    parts.push({ kind, text: written, href });
    at = match.index + written.length;
  }
  if (at < text.length) parts.push({ kind: 'text', text: text.slice(at) });
  return parts;
};

// Whether the text has anything tappable at all (most messages do not).
export const hasLinks = (text) => splitLinks(text).some((part) => part.kind !== 'text');

// The first web link: the one the preview card is for (as on the server).
// GIPHY links are GIFs, drawn as the GIF itself.
export const firstWebLink = (text) => {
  const first = splitLinks(text).find((part) => part.kind === 'web');
  if (!first) return null;
  // No URL(): React Native's has no hostname.
  const host = (/^https?:\/\/([^/?#:]+)/i.exec(first.href)?.[1] ?? '').toLowerCase();
  if (host === 'giphy.com' || host.endsWith('.giphy.com')) return null;
  return first;
};
