const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const store = require('../integrations/store');
const vault = require('../integrations/vault');

/**
 * Revoking a person's "Sign in with Apple" when they delete their account,
 * as Apple requires of every app that offers it.
 *
 * Apple only revokes a token it gave us, and it gives one only in exchange for
 * the one-time `authorizationCode` the iPhone receives at sign-in (valid five
 * minutes, usable once). So:
 *
 *   - at sign-in, the app sends that code along; the server swaps it for a
 *     refresh token right away and keeps it, sealed like the panel's keys;
 *   - at deletion, the stored token is revoked, or a fresh code the app sends
 *     with the deletion is swapped and revoked there and then.
 *
 * Both talks with Apple need a "client secret": a short-lived note signed with
 * a Sign in with Apple key (.p8), its Key ID and the Team ID, set in the admin
 * panel (Third-Party APIs, "Sign in with Apple"). Without that key nothing is
 * kept or revoked and nothing else stops: the account is deleted anyway.
 */

const APPLE = 'https://appleid.apple.com';
const SEAL_SLOT = 'user.appleRefreshToken';

const toPem = (raw) => {
  const body = String(raw || '')
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const lines = body.match(/.{1,64}/g) || [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`;
};

/** Everything needed, from one set of values, or null when incomplete. */
const configFrom = (values = {}) => {
  const { keyId, teamId, privateKey } = values;
  const clientId = values.clientId || env.apple.clientIds[0] || 'com.daizo.app';
  if (!keyId || !teamId || !privateKey) return null;
  let key;
  try {
    key = crypto.createPrivateKey(toPem(privateKey));
  } catch {
    return null;
  }
  if (key.asymmetricKeyType !== 'ec') return null;
  return { keyId, teamId, clientId, key };
};

const config = () => configFrom(store.appleSignIn());
const isConfigured = () => Boolean(config());

// The signed note Apple asks for in place of a password (ES256, five minutes).
const clientSecret = (cfg, now = Date.now()) =>
  jwt.sign(
    { iss: cfg.teamId, sub: cfg.clientId, aud: APPLE, iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 300 },
    cfg.key,
    { algorithm: 'ES256', keyid: cfg.keyId }
  );

// Every call that leaves the server, in one place so tests replace it.
const outside = {
  post: async (path, form) => {
    if (env.nodeEnv === 'test') throw new Error('Refusing to call Apple from a test');
    const response = await fetch(`${APPLE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(10000),
    });
    const text = await response.text();
    let body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { raw: text.slice(0, 200) };
    }
    return { status: response.status, body };
  },
};

/** Swaps a one-time authorizationCode for Apple's tokens. Throws on refusal. */
const exchangeCode = async (cfg, code) => {
  const { status, body } = await outside.post('/auth/token', {
    client_id: cfg.clientId,
    client_secret: clientSecret(cfg),
    code,
    grant_type: 'authorization_code',
  });
  if (status !== 200) {
    const err = new Error(`Apple refused the code: ${body.error || status}`);
    err.appleError = body.error || null;
    throw err;
  }
  return { refreshToken: body.refresh_token || null, accessToken: body.access_token || null };
};

const revokeToken = async (cfg, token, hint) => {
  const { status, body } = await outside.post('/auth/revoke', {
    client_id: cfg.clientId,
    client_secret: clientSecret(cfg),
    token,
    token_type_hint: hint,
  });
  if (status !== 200) throw new Error(`Apple did not revoke the token: ${body.error || status}`);
};

/**
 * At sign-in: the sealed refresh token to keep on the account, or null. Never
 * throws: signing in must not depend on this.
 */
const tokenToKeep = async (authorizationCode) => {
  if (!authorizationCode) return null;
  const cfg = config();
  if (!cfg || !vault.isReady()) return null;
  try {
    const { refreshToken } = await exchangeCode(cfg, authorizationCode);
    return refreshToken ? vault.seal(refreshToken, SEAL_SLOT) : null;
  } catch (err) {
    console.warn(`[apple] could not keep a token for later revoking: ${err.message}`);
    return null;
  }
};

/**
 * At account deletion. Uses the fresh code if the app sent one, otherwise the
 * token kept at sign-in. Resolves to 'revoked', 'no-key', 'no-token' or
 * 'failed'; never throws, because the deletion goes ahead regardless.
 */
const revokeForDeletion = async ({ authorizationCode, sealedRefreshToken } = {}) => {
  const cfg = config();
  if (!cfg) return 'no-key';
  try {
    if (authorizationCode) {
      const { refreshToken, accessToken } = await exchangeCode(cfg, authorizationCode);
      if (refreshToken) await revokeToken(cfg, refreshToken, 'refresh_token');
      else if (accessToken) await revokeToken(cfg, accessToken, 'access_token');
      else return 'no-token';
      return 'revoked';
    }
    if (sealedRefreshToken && vault.isReady()) {
      await revokeToken(cfg, vault.open(sealedRefreshToken, SEAL_SLOT), 'refresh_token');
      return 'revoked';
    }
    return 'no-token';
  } catch (err) {
    console.warn(`[apple] revoking on account deletion failed: ${err.message}`);
    return 'failed';
  }
};

/**
 * For the panel's connection test: a made-up code. Apple answers
 * "invalid_grant" when it accepted the key and only the code is wrong, and
 * "invalid_client" when it did not accept the key.
 */
const probe = async (cfg) => {
  try {
    await exchangeCode(cfg, 'daizo-connection-test');
    return 'accepted';
  } catch (err) {
    if (err.appleError === 'invalid_grant') return 'accepted';
    if (err.appleError === 'invalid_client') return 'refused';
    throw err;
  }
};

module.exports = {
  configFrom,
  isConfigured,
  clientSecret,
  exchangeCode,
  tokenToKeep,
  revokeForDeletion,
  probe,
  outside,
  SEAL_SLOT,
};
