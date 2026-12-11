const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const zlib = require('zlib');

/**
 * Fetching a page or picture someone pasted into a chat, without letting that
 * address reach anything but the public internet.
 *
 *  - http and https only, on their usual ports (80 / 443).
 *  - The name is looked up here, every address it gives must be public, and
 *    the connection goes to one of those very addresses: a name cannot pass
 *    the check and then point somewhere private (DNS rebinding).
 *  - Each redirect is checked the same way, at most MAX_REDIRECTS of them.
 *  - A short time limit for the whole thing, and a size limit on what is read
 *    (after unzipping, so a small zip bomb cannot blow up into gigabytes).
 *
 * Never sends cookies, the user's details or anything of ours but a plain
 * User-Agent.
 */

const MAX_REDIRECTS = 4;
const USER_AGENT = 'Mozilla/5.0 (compatible; DaizoLinkPreview/1.0)';

class FetchError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

// Everything that is not the public internet: this machine, the VPS's own
// network, cloud metadata (169.254.169.254), carrier NAT, test and reserved
// ranges, multicast. IPv6 is allowed only in global unicast (2000::/3) and
// not in the special parts of it.
const BLOCKED = new net.BlockList();
[
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
].forEach(([address, prefix]) => BLOCKED.addSubnet(address, prefix, 'ipv4'));
[
  ['2001::', 23], // Teredo, benchmarking and other protocol ranges
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4: carries an IPv4 address inside
].forEach(([address, prefix]) => BLOCKED.addSubnet(address, prefix, 'ipv6'));

const isPublicAddress = (address) => {
  const family = net.isIP(address);
  if (family === 4) return !BLOCKED.check(address, 'ipv4');
  if (family === 6) {
    const first = parseInt(address.split(':')[0] || '0', 16);
    // Global unicast only: no ::1, ::ffff:a.b.c.d, fc00::/7, fe80::/10, ff00::/8...
    if (!(first >= 0x2000 && first <= 0x3fff)) return false;
    return !BLOCKED.check(address, 'ipv6');
  }
  return false;
};

// Used by the socket in place of the system lookup: the connection can only
// go to an address that passed the check.
const publicLookup = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || !addresses.every((entry) => isPublicAddress(entry.address))) {
      return callback(new FetchError('That address is not on the public internet', 'BLOCKED_ADDRESS'));
    }
    if (options && options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};

// A URL this module may open, or a FetchError saying why not.
const checkUrl = (raw) => {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchError('Not a web address', 'BAD_URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchError('Only web links', 'BAD_URL');
  if (url.username || url.password) throw new FetchError('Addresses with a password are not fetched', 'BAD_URL');
  const defaultPort = url.protocol === 'https:' ? '443' : '80';
  if (url.port && url.port !== defaultPort) throw new FetchError('Only the usual web ports', 'BAD_URL');
  // An address written as numbers never goes through the lookup above.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new FetchError('Not a web address', 'BAD_URL');
  if (net.isIP(host) && !isPublicAddress(host)) {
    throw new FetchError('That address is not on the public internet', 'BLOCKED_ADDRESS');
  }
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) {
    throw new FetchError('That address is not on the public internet', 'BLOCKED_ADDRESS');
  }
  return url;
};

const unzipperFor = (encoding) => {
  switch ((encoding || '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip();
    case 'deflate':
      return zlib.createInflate();
    case 'br':
      return zlib.createBrotliDecompress();
    case '':
    case 'identity':
      return null;
    default:
      throw new FetchError('Unknown content encoding', 'BAD_RESPONSE');
  }
};

// One request, no redirects followed. Resolves to the response's head (and
// `body`, unless it is a redirect).
const requestOnce = (url, { accept, maxBytes, truncate, deadline }) =>
  new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const req = lib.request(
      url,
      {
        method: 'GET',
        agent: false,
        lookup: publicLookup,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: accept,
          'Accept-Language': 'en',
          'Accept-Encoding': 'gzip, deflate, br',
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return finish(resolve, { status, headers: res.headers, location: res.headers.location });
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return finish(reject, new FetchError(`The site answered ${status}`, 'BAD_STATUS'));
        }
        let stream = res;
        try {
          const unzip = unzipperFor(res.headers['content-encoding']);
          if (unzip) stream = res.pipe(unzip);
        } catch (err) {
          res.resume();
          return finish(reject, err);
        }
        const chunks = [];
        let size = 0;
        const done = () => finish(resolve, { status, headers: res.headers, body: Buffer.concat(chunks) });
        stream.on('data', (chunk) => {
          if (settled) return;
          const room = maxBytes - size;
          if (chunk.length > room) {
            if (!truncate) {
              req.destroy();
              return finish(reject, new FetchError('Too big', 'TOO_BIG'));
            }
            // A page: the part that matters (the <head>) is at the start.
            chunks.push(chunk.subarray(0, room));
            size = maxBytes;
            req.destroy();
            return done();
          }
          chunks.push(chunk);
          size += chunk.length;
        });
        stream.on('end', done);
        stream.on('error', (err) => finish(reject, new FetchError(err.message, 'BAD_RESPONSE')));
      }
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish(reject, new FetchError('The site took too long', 'TIMEOUT'));
    }, Math.max(1, deadline - Date.now()));
    req.on('error', (err) => finish(reject, err instanceof FetchError ? err : new FetchError(err.message, err.code || 'NETWORK')));
    req.end();
  });

/**
 * GET `raw`, following redirects. Resolves to { url (where it ended up),
 * contentType, body (Buffer) }; rejects with a FetchError.
 *
 *   accept     the Accept header
 *   maxBytes   most bytes read after unzipping
 *   truncate   over maxBytes: keep the start (pages) instead of failing (pictures)
 *   timeoutMs  for the whole thing, redirects included
 */
const fetchSafe = async (raw, { accept = '*/*', maxBytes = 512 * 1024, truncate = false, timeoutMs = 6000 } = {}) => {
  const deadline = Date.now() + timeoutMs;
  let url = checkUrl(raw);
  for (let hop = 0; ; hop += 1) {
    const res = await requestOnce(url, { accept, maxBytes, truncate, deadline });
    if (res.location === undefined) {
      return { url: url.toString(), contentType: String(res.headers['content-type'] || ''), body: res.body };
    }
    if (hop >= MAX_REDIRECTS) throw new FetchError('Too many redirects', 'REDIRECTS');
    let next;
    try {
      next = new URL(res.location, url).toString();
    } catch {
      throw new FetchError('The site sent a broken redirect', 'BAD_RESPONSE');
    }
    url = checkUrl(next);
  }
};

module.exports = { fetchSafe, isPublicAddress, checkUrl, FetchError };
