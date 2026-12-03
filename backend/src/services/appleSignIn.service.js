const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

/**
 * Checks the identity token an iPhone gets from "Sign in with Apple".
 *
 * The token is a JWT signed by Apple with one of the keys it publishes. It is
 * genuine when the signature matches one of those keys, Apple is the issuer,
 * it has not expired, and it was made for one of our apps (the audience is the
 * app's bundle ID: APPLE_CLIENT_IDS, "com.daizo.app" unless set). No Apple
 * secret is needed for this; one is only needed to revoke tokens.
 */
const APPLE_ISSUER = 'https://appleid.apple.com';
const KEYS_URL = 'https://appleid.apple.com/auth/keys';
const KEYS_CACHE_MS = 6 * 60 * 60 * 1000;

let cached = null; // { keys, expires }

const fetchAppleKeys = async () => {
  const response = await fetch(KEYS_URL, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Apple keys: HTTP ${response.status}`);
  const body = await response.json();
  if (!Array.isArray(body?.keys)) throw new Error('Apple keys: unexpected answer');
  return body.keys;
};

// Apple's keys, from memory when they were read lately. A token signed with a
// key that is not among them makes them be read again once: Apple rotates.
const appleKeys = async (fetchKeys, { fresh = false } = {}) => {
  const now = Date.now();
  if (!fresh && cached && cached.expires > now) return cached.keys;
  const keys = await fetchKeys();
  cached = { keys, expires: now + KEYS_CACHE_MS };
  return keys;
};

const resetKeyCache = () => {
  cached = null;
};

/**
 * Resolves to { appleId, email, emailVerified } for a genuine token, and
 * rejects otherwise. `email` can be one of Apple's private relay addresses.
 * `fetchKeys` and `audience` are for tests.
 */
const verifyIdentityToken = async (identityToken, { fetchKeys = fetchAppleKeys, audience = env.apple.clientIds } = {}) => {
  const decoded = jwt.decode(identityToken, { complete: true });
  const kid = decoded?.header?.kid;
  if (!kid || decoded.header.alg !== 'RS256') throw new Error('Not an Apple identity token');

  let jwk = (await appleKeys(fetchKeys)).find((key) => key.kid === kid);
  if (!jwk) jwk = (await appleKeys(fetchKeys, { fresh: true })).find((key) => key.kid === kid);
  if (!jwk) throw new Error('Signed with a key Apple does not list');

  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const payload = jwt.verify(identityToken, publicKey, {
    algorithms: ['RS256'],
    issuer: APPLE_ISSUER,
    audience,
  });
  if (!payload.sub) throw new Error('No Apple user id in the token');

  return {
    appleId: String(payload.sub),
    email: payload.email ? String(payload.email).toLowerCase() : null,
    // Apple sends this as the string "true" or as a boolean.
    emailVerified: payload.email_verified === true || payload.email_verified === 'true',
  };
};

module.exports = { verifyIdentityToken, resetKeyCache, APPLE_ISSUER };
