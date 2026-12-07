const crypto = require('crypto');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const integrations = require('../integrations/store');
const { isE164 } = require('../utils/phone');

/**
 * Checks the token the app gets from Firebase after the person typed the SMS
 * code (phone-number sign-in), and says which number it proves.
 *
 * The check is Firebase's own (firebase-admin verifyIdToken with
 * checkRevoked): signed by Google, for our Firebase project, not expired, and
 * not revoked or disabled since. The second part asks Firebase, which is why
 * a service-account key is needed (admin panel, Third-Party APIs, "Firebase").
 *
 * The number comes from the token and only from the token: whatever number
 * the app might send alongside is never looked at.
 */

const NOT_SET_UP = () =>
  new ApiError(503, 'Phone sign-in is not set up on the server yet. Please use email, Google or Apple for now.', {
    code: 'PHONE_LOGIN_NOT_CONFIGURED',
  });

/**
 * The parts of a service-account key file that are needed, or a sentence
 * saying what is wrong with it (shown to the admin; never contains the key).
 */
const parseServiceAccount = (text) => {
  let file;
  try {
    file = JSON.parse(String(text ?? ''));
  } catch {
    return { error: 'This is not the .json key file. Copy the whole file, from the first { to the last }.' };
  }
  if (file?.type !== 'service_account') {
    return { error: 'This .json file is not a service account key. Make one under Project settings > Service accounts.' };
  }
  const projectId = String(file.project_id || '');
  const clientEmail = String(file.client_email || '');
  const privateKey = String(file.private_key || '');
  if (!/^[a-z0-9-]{4,40}$/.test(projectId)) return { error: 'The key file has no Firebase project ID in it.' };
  if (!/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(clientEmail)) {
    return { error: 'The key file has no service account address in it.' };
  }
  if (!privateKey.includes('PRIVATE KEY')) return { error: 'The key file has no private key in it.' };
  return { projectId, clientEmail, privateKey };
};

const refuseInTests = (what) => () => {
  throw new Error(`No outside calls in tests: mock firebaseAuth.outside.${what}`);
};

// Firebase apps by key, so a key is set up once and not on every sign-in. A
// handful at most: the key in use, and ones the admin panel just tested.
const apps = new Map();
const MAX_APPS = 3;

const appFor = (account) => {
  // Loaded here, not at the top: tests never reach Firebase, and the rest of
  // the server has no use for it.
  const { initializeApp, cert, deleteApp } = require('firebase-admin/app');
  const id = crypto
    .createHash('sha256')
    .update(`${account.clientEmail}\n${account.privateKey}`)
    .digest('hex')
    .slice(0, 16);
  if (apps.has(id)) return apps.get(id);

  const app = initializeApp(
    {
      credential: cert({
        projectId: account.projectId,
        clientEmail: account.clientEmail,
        privateKey: account.privateKey,
      }),
      projectId: account.projectId,
    },
    `daizo-phone-${id}`
  );
  apps.set(id, app);
  if (apps.size > MAX_APPS) {
    const [oldestId, oldest] = apps.entries().next().value;
    apps.delete(oldestId);
    deleteApp(oldest).catch(() => {});
  }
  return app;
};

const auth = (account) => require('firebase-admin/auth').getAuth(appFor(account));

// Every call that leaves the server, so tests replace them and can never
// reach Firebase by forgetting to.
const outside = {
  verifyIdToken:
    env.nodeEnv === 'test'
      ? refuseInTests('verifyIdToken')
      : (account, idToken) => auth(account).verifyIdToken(idToken, true),
  // Asks for an account that cannot exist. Firebase answers "no such user"
  // only to a key it accepts and that may read accounts, which is exactly
  // what checking a sign-in needs.
  probe:
    env.nodeEnv === 'test'
      ? refuseInTests('probe')
      : async (account) => {
          try {
            await auth(account).getUser('daizo-connection-test');
          } catch (err) {
            if (err?.code === 'auth/user-not-found') return;
            throw err;
          }
        },
  // Removes the Firebase sign-in for a number. Nothing to remove is fine.
  deleteByPhone:
    env.nodeEnv === 'test'
      ? refuseInTests('deleteByPhone')
      : async (account, phone) => {
          try {
            const record = await auth(account).getUserByPhoneNumber(phone);
            await auth(account).deleteUser(record.uid);
            return true;
          } catch (err) {
            if (err?.code === 'auth/user-not-found') return false;
            throw err;
          }
        },
};

// Answers that are about this server (its key, Firebase being unreachable),
// not about the person's token: those are "try again later", never 401.
const isServerSide = (err) => {
  const code = String(err?.code || '');
  return (
    code.startsWith('app/') ||
    ['auth/internal-error', 'auth/insufficient-permission', 'auth/project-not-found', 'auth/invalid-credential'].includes(code)
  );
};

/**
 * Returns { uid, phone } for a genuine token: phone as "+<country><number>".
 * 401 for a token that is fake, expired, for another project, revoked or
 * carries no phone number; 503 when the server has no working key.
 */
const verifyPhoneToken = async (idToken) => {
  const text = integrations.firebase().serviceAccount;
  if (!text) throw NOT_SET_UP();
  const account = parseServiceAccount(text);
  if (account.error) {
    console.error(`[phone-login] the Firebase key cannot be used: ${account.error}`);
    throw NOT_SET_UP();
  }

  let decoded;
  try {
    decoded = await outside.verifyIdToken(account, idToken);
  } catch (err) {
    if (isServerSide(err)) {
      console.error(`[phone-login] could not check a sign-in with Firebase (${err.code || err.message})`);
      throw new ApiError(503, "We couldn't check your sign-in right now. Please try again in a minute.", {
        code: 'PHONE_LOGIN_UNAVAILABLE',
      });
    }
    // Fake, expired, for another project, revoked, or the Firebase user was
    // disabled: the person has to confirm the number again.
    throw new ApiError(401, 'Your phone sign-in could not be verified. Please request a new code.', {
      code: 'PHONE_TOKEN_INVALID',
    });
  }

  const phone = decoded?.phone_number;
  if (!isE164(phone)) {
    throw new ApiError(401, 'This sign-in did not include a confirmed phone number. Please request a new code.', {
      code: 'PHONE_TOKEN_INVALID',
    });
  }
  return { uid: decoded.uid, phone };
};

/**
 * When an account is deleted: its number's Firebase sign-in goes too, so
 * Firebase keeps no record of the person. Resolves to 'deleted', 'none'
 * (Firebase had nothing), 'no-key' or 'failed'; never throws, because the
 * deletion goes ahead regardless.
 */
const forgetPhone = async (phone) => {
  if (!phone) return 'none';
  const text = integrations.firebase().serviceAccount;
  const account = text ? parseServiceAccount(text) : null;
  if (!account || account.error) return 'no-key';
  try {
    return (await outside.deleteByPhone(account, phone)) ? 'deleted' : 'none';
  } catch (err) {
    console.warn(`[account-deletion] could not remove the Firebase sign-in (${err.code || err.message})`);
    return 'failed';
  }
};

module.exports = { verifyPhoneToken, forgetPhone, parseServiceAccount, isServerSide, outside };
