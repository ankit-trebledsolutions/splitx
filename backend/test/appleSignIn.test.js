require('../testkit/safeEnv');

/**
 * Checking a "Sign in with Apple" identity token: signed by a key Apple
 * lists, issued by Apple, for our app, not expired. Apple's keys are replaced
 * by a key pair made here, so nothing is fetched.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const { assertSafe } = require('../testkit/safeEnv');
const env = require('../src/config/env');
assertSafe(env);

const { verifyIdentityToken, resetKeyCache, APPLE_ISSUER } = require('../src/services/appleSignIn.service');
const { phoneKey, emailKey } = require('../src/utils/contactKeys');

const pair = (kid) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } };
};
const apple = pair('apple-key-1');
const rotated = pair('apple-key-2');
const stranger = pair('apple-key-1'); // same key id, somebody else's key

const tokenFrom = (signer, claims = {}, options = {}) =>
  jwt.sign({ sub: '001234.abc', email: 'Riya@Example.test', email_verified: 'true', ...claims }, signer.privateKey, {
    algorithm: 'RS256',
    keyid: signer.kid,
    issuer: APPLE_ISSUER,
    audience: 'com.daizo.app',
    expiresIn: '10m',
    ...options,
  });

const keys = (...list) => async () => list.map((entry) => entry.jwk);

test('a genuine token gives the Apple id and the email, lower-cased', async () => {
  resetKeyCache();
  const result = await verifyIdentityToken(tokenFrom(apple), { fetchKeys: keys(apple) });
  assert.deepEqual(result, { appleId: '001234.abc', email: 'riya@example.test', emailVerified: true });
});

test('our app is the default audience', () => {
  assert.deepEqual(env.apple.clientIds, ['com.daizo.app']);
});

test('a token for another app, from another issuer, expired or unsigned is refused', async () => {
  resetKeyCache();
  const options = { fetchKeys: keys(apple) };
  await assert.rejects(verifyIdentityToken(tokenFrom(apple, {}, { audience: 'com.other.app' }), options));
  await assert.rejects(verifyIdentityToken(tokenFrom(apple, {}, { issuer: 'https://evil.example' }), options));
  await assert.rejects(verifyIdentityToken(tokenFrom(apple, {}, { expiresIn: -10 }), options));
  await assert.rejects(verifyIdentityToken('not-a-token', options));
  // "alg: none" and HMAC tokens never reach the key lookup.
  const hmac = jwt.sign({ sub: 'x' }, 'secret', { keyid: apple.kid, issuer: APPLE_ISSUER, audience: 'com.daizo.app' });
  await assert.rejects(verifyIdentityToken(hmac, options));
});

test('a token signed by someone else under the same key id is refused', async () => {
  resetKeyCache();
  await assert.rejects(verifyIdentityToken(tokenFrom(stranger), { fetchKeys: keys(apple) }));
});

test('a key Apple started using since the last read is fetched once more', async () => {
  resetKeyCache();
  let reads = 0;
  const fetchKeys = async () => {
    reads += 1;
    return reads === 1 ? [apple.jwk] : [apple.jwk, rotated.jwk];
  };
  await verifyIdentityToken(tokenFrom(apple), { fetchKeys });
  const result = await verifyIdentityToken(tokenFrom(rotated, { sub: 'second' }), { fetchKeys });
  assert.equal(result.appleId, 'second');
  assert.equal(reads, 2);
  // And they are kept: a third token costs no read.
  await verifyIdentityToken(tokenFrom(rotated), { fetchKeys });
  assert.equal(reads, 2);
});

test('no email in the token is not an error here: a returning person has none', async () => {
  resetKeyCache();
  const token = tokenFrom(apple, { email: undefined, email_verified: undefined });
  const result = await verifyIdentityToken(token, { fetchKeys: keys(apple) });
  assert.deepEqual(result, { appleId: '001234.abc', email: null, emailVerified: false });
});

test('contacts are compared by the last ten digits of a number and the lower-case address', () => {
  assert.equal(phoneKey('+91 98765 43210'), '9876543210');
  assert.equal(phoneKey('098765-43210'), '9876543210');
  assert.equal(phoneKey('(415) 555-0100'), '4155550100');
  assert.equal(phoneKey('12345'), null);
  assert.equal(phoneKey(''), null);
  assert.equal(phoneKey(undefined), null);
  assert.equal(emailKey('  Riya@Example.TEST '), 'riya@example.test');
  assert.equal(emailKey('not an email'), null);
});
