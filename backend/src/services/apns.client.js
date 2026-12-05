const crypto = require('crypto');
const http2 = require('http2');
const env = require('../config/env');
const store = require('../integrations/store');

/**
 * Sends pushes straight to Apple (APNs), for the one kind Expo's push service
 * cannot send: VoIP pushes, which make an iPhone show its own call screen for
 * a group call (voipPush.service, callRing.service).
 *
 * Token-based, as Apple prefers: every request carries a short signed note
 * (a JWT, ES256) made with the team's Apple push key, over HTTP/2, which Apple
 * requires. The key, its Key ID, the Team ID, the bundle ID and the
 * environment come from the admin panel or the server's env
 * (integrations/store: apns). Nothing here logs any of them, or a phone's token.
 */

const HOSTS = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};

// Builds run from Xcode get sandbox tokens; TestFlight and App Store builds
// get production ones. A token sent to the wrong one is a BadDeviceToken.
const otherEnvironment = (environment) => (environment === 'sandbox' ? 'production' : 'sandbox');

const TIMEOUT_MS = 10 * 1000;
// Apple refuses a provider token older than an hour, and one renewed more
// often than every 20 minutes.
const TOKEN_LIFE_MS = 50 * 60 * 1000;
// A connection nobody has used for this long is closed; the next push opens another.
const IDLE_MS = 15 * 60 * 1000;

// The key as PEM, whatever form it arrived in: the .p8 file as it is, the same
// on one line (an env file, the admin panel's box), or the key alone.
const toPem = (raw) => {
  const body = String(raw || '')
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!body) return '';
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`;
};

// Parsed once per key, not once per push.
let parsed = { raw: null, key: null, fingerprint: '' };

// The key, if it is an Apple push key (an EC P-256 private key), else null.
const keyOf = (raw) => {
  if (parsed.raw === raw) return parsed;
  let key = null;
  try {
    const candidate = crypto.createPrivateKey(toPem(raw));
    if (candidate.asymmetricKeyType === 'ec' && candidate.asymmetricKeyDetails?.namedCurve === 'prime256v1') {
      key = candidate;
    }
  } catch {
    key = null;
  }
  // Tells keys apart in the token cache without keeping the key in a string.
  const fingerprint = key ? crypto.createHash('sha256').update(toPem(raw)).digest('hex').slice(0, 16) : '';
  parsed = { raw, key, fingerprint };
  return parsed;
};

/**
 * Everything needed to send, from one set of values (the panel's or the
 * server's; see integrations/store), or null when something is missing or the
 * key is not a key.
 */
const configFrom = (values = {}) => {
  const { keyId, teamId, privateKey, bundleId } = values;
  if (!keyId || !teamId || !privateKey || !bundleId) return null;
  const { key, fingerprint } = keyOf(privateKey);
  if (!key) return null;
  return {
    keyId,
    teamId,
    bundleId,
    key,
    fingerprint,
    environment: values.environment === 'sandbox' ? 'sandbox' : 'production',
  };
};

// The values in use right now. Read every time: the panel can change them.
const config = () => configFrom(store.apns());

const isConfigured = () => Boolean(config());

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

let cachedToken = null; // { id, token, at }

// The signed note Apple asks for, reused for TOKEN_LIFE_MS.
const providerToken = (cfg, now = Date.now(), { fresh = false } = {}) => {
  const id = `${cfg.keyId}.${cfg.teamId}.${cfg.fingerprint}`;
  if (!fresh && cachedToken && cachedToken.id === id && now - cachedToken.at < TOKEN_LIFE_MS && now >= cachedToken.at) {
    return cachedToken.token;
  }
  const unsigned = `${base64url({ alg: 'ES256', kid: cfg.keyId })}.${base64url({ iss: cfg.teamId, iat: Math.floor(now / 1000) })}`;
  // JWTs want the signature as r and s side by side, not DER.
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: cfg.key, dsaEncoding: 'ieee-p1363' });
  cachedToken = { id, token: `${unsigned}.${signature.toString('base64url')}`, at: now };
  return cachedToken.token;
};

// One HTTP/2 connection per Apple host, kept open between pushes as Apple asks.
const sessions = new Map();

const sessionFor = (origin) => {
  const open = sessions.get(origin);
  if (open && !open.closed && !open.destroyed) return open;
  const session = http2.connect(origin);
  const forget = () => {
    if (sessions.get(origin) === session) sessions.delete(origin);
  };
  // Without an 'error' listener a dropped connection would take the server down.
  session.on('error', forget);
  session.on('goaway', forget);
  session.on('close', forget);
  session.setTimeout(IDLE_MS, () => session.close());
  // An idle connection to Apple must not keep the process alive on shutdown.
  session.unref();
  sessions.set(origin, session);
  return session;
};

// Resolves to { status, body } once Apple has answered.
const request = (origin, headers, body) =>
  new Promise((resolve, reject) => {
    let stream;
    try {
      stream = sessionFor(origin).request({ ':method': 'POST', ...headers });
    } catch (err) {
      reject(err);
      return;
    }
    let status = 0;
    let text = '';
    stream.setEncoding('utf8');
    stream.on('response', (answer) => {
      status = Number(answer[':status']);
    });
    stream.on('data', (chunk) => {
      text += chunk;
    });
    stream.on('end', () => resolve({ status, body: text }));
    stream.on('error', reject);
    stream.setTimeout(TIMEOUT_MS, () => {
      stream.close(http2.constants.NGHTTP2_CANCEL);
      reject(new Error('timeout'));
    });
    stream.end(body);
  });

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock apns.client outside.request');
};

// Every call that leaves the server goes through here, so tests replace it and
// can never reach Apple by forgetting to.
const outside = {
  request: env.nodeEnv === 'test' ? refuseInTests : request,
};

const reasonOf = ({ body }) => {
  try {
    return JSON.parse(body).reason || null;
  } catch {
    return null;
  }
};

/**
 * One push to one phone. Never throws; resolves to
 *   { ok, status, reason, environment }
 * where `reason` is Apple's word for a refusal (BadDeviceToken, Unregistered,
 * InvalidProviderToken, ...), or 'Timeout' / 'Unreachable' when Apple could
 * not be asked, and `environment` is where it was sent.
 *
 * pushType 'voip' goes to the bundle ID's .voip topic. expiresAt (epoch ms) is
 * when Apple stops trying a phone it cannot reach; 0 tries once only.
 */
const send = async (
  { token, payload, pushType = 'voip', priority = 10, expiresAt = 0, environment } = {},
  cfg = config()
) => {
  const where = environment === 'sandbox' || environment === 'production' ? environment : cfg?.environment;
  if (!cfg) return { ok: false, status: 0, reason: 'NotConfigured', environment: where };

  const attempt = (fresh) =>
    outside.request(
      HOSTS[where],
      {
        ':path': `/3/device/${token}`,
        authorization: `bearer ${providerToken(cfg, Date.now(), { fresh })}`,
        'apns-topic': pushType === 'voip' ? `${cfg.bundleId}.voip` : cfg.bundleId,
        'apns-push-type': pushType,
        'apns-priority': String(priority),
        'apns-expiration': String(expiresAt > 0 ? Math.floor(expiresAt / 1000) : 0),
        'content-type': 'application/json',
      },
      JSON.stringify(payload ?? {})
    );

  try {
    let answer = await attempt(false);
    // A clock that drifted: one new note, once.
    if (answer.status === 403 && reasonOf(answer) === 'ExpiredProviderToken') answer = await attempt(true);
    const ok = answer.status === 200;
    return { ok, status: answer.status, reason: ok ? null : reasonOf(answer) || `HTTP ${answer.status}`, environment: where };
  } catch (err) {
    return { ok: false, status: 0, reason: err.message === 'timeout' ? 'Timeout' : 'Unreachable', environment: where };
  }
};

// A device token no phone has: Apple checks the key before the token, so a
// key it accepts gets "BadDeviceToken" back, and nothing reaches anyone.
const PROBE_TOKEN = '0'.repeat(64);

/**
 * Asks Apple whether it accepts a key, for the admin panel's check before
 * saving (integrations/testers). Resolves to { ok, reason }.
 */
const probe = async (cfg) => {
  const answer = await send({ token: PROBE_TOKEN, payload: {}, expiresAt: 0 }, cfg);
  if (answer.reason === 'BadDeviceToken') return { ok: true, reason: null };
  return { ok: false, reason: answer.reason };
};

// Closes the connections to Apple (shutdown).
const close = () => {
  for (const session of sessions.values()) session.close();
  sessions.clear();
};

module.exports = {
  HOSTS,
  outside,
  toPem,
  configFrom,
  config,
  isConfigured,
  providerToken,
  otherEnvironment,
  send,
  probe,
  close,
};
