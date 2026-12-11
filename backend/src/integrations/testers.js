const { StreamClient } = require('@stream-io/node-sdk');
const { PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const env = require('../config/env');
const r2Storage = require('../storage/r2.storage');
const apnsClient = require('../services/apns.client');
const firebaseAuth = require('../services/firebaseAuth.service');
const appleRevoke = require('../services/appleRevoke.service');
const { packsOf: revenuecatPacks } = require('../services/revenuecat.service');
const { testNumbersOf: msg91TestNumbers } = require('../services/msg91.service');
const rekognitionClient = require('../services/rekognition.client');


/**
 * Asks each provider whether it accepts a set of keys, before they are saved.
 *
 * A key that is wrong takes its feature down for everyone the moment it is
 * saved — a mistyped Resend key and nobody can sign up. So saving runs one of
 * these first and refuses a key the provider turned away.
 *
 * Each returns { ok, message, note? }. `message` is written for the admin and
 * never contains a key. `note` is for something that is fine to save but worth
 * knowing. A provider that cannot be reached at all is a failure too: keys
 * that could not be checked are not saved as if they had been.
 */

const TIMEOUT_MS = 10 * 1000;

const refuseInTests = (what) => () => {
  throw new Error(`No outside calls in tests: mock testers.outside.${what}`);
};

// Every call that leaves the server goes through here, so tests can replace
// them and can never reach a real provider by forgetting to.
const outside = {
  fetch:
    env.nodeEnv === 'test'
      ? refuseInTests('fetch')
      : (url, init = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }),
  streamApp:
    env.nodeEnv === 'test'
      ? refuseInTests('streamApp')
      : (apiKey, apiSecret) => new StreamClient(apiKey, apiSecret, { timeout: TIMEOUT_MS }).getApp(),
  // Stores a tiny file and removes it again: proves the keys, the bucket and
  // the token's permission on it in one go, which is exactly what uploads need.
  r2PutAndRemove:
    env.nodeEnv === 'test'
      ? refuseInTests('r2PutAndRemove')
      : async (keys) => {
          const client = r2Storage.clientFor(keys);
          const probe = { Bucket: keys.bucket, Key: '.splix-connection-test' };
          const options = { abortSignal: AbortSignal.timeout(TIMEOUT_MS) };
          try {
            await client.send(new PutObjectCommand({ ...probe, Body: 'ok', ContentType: 'text/plain' }), options);
            await client.send(new DeleteObjectCommand(probe), options);
          } finally {
            client.destroy();
          }
        },
};

const ok = (message, note) => ({ ok: true, message, ...(note ? { note } : {}) });
const failed = (message) => ({ ok: false, message });

const unreachable = (name) =>
  failed(`${name} could not be reached, so the keys could not be checked. Try again in a moment.`);

const json = (res) => res.json().catch(() => null);

// "Splix <noreply@splix.app>" and "noreply@splix.app" both give "splix.app".
const domainOf = (from) => (/@([^\s<>@]+?)>?\s*$/.exec(String(from)) || [])[1]?.toLowerCase() || '';

const resend = async ({ apiKey, from }) => {
  if (!apiKey) return failed('Enter the API key.');
  if (!from) return failed('Enter the sender address.');

  let res;
  try {
    res = await outside.fetch('https://api.resend.com/domains', {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  } catch {
    return unreachable('Resend');
  }
  const body = await json(res);

  // A key made with "Sending access" only. It sends perfectly well; it is
  // just not allowed to list the account's domains, so the sender address
  // cannot be checked from here.
  if (res.status === 401 && body?.name === 'restricted_api_key') {
    return ok(
      'Resend accepted the key.',
      'This key can only send, so the sender address could not be checked. Use "Send test to me" on an email template to make sure emails arrive.'
    );
  }
  if (res.status === 401 || res.status === 403) {
    return failed('Resend did not accept this key. Copy it again from Resend > API Keys.');
  }
  if (!res.ok) return failed(`Resend answered with an error (${res.status}). Try again in a moment.`);

  const domain = domainOf(from);
  if (domain === 'resend.dev') {
    return ok(
      'Resend accepted the key.',
      'The sender is Resend\'s test address, which only delivers to the inbox of the Resend account owner. Verify your own domain before real people sign up.'
    );
  }

  const verified = (body?.data || []).filter((entry) => entry.status === 'verified').map((entry) => entry.name);
  const allowed = verified.some((name) => domain === name || domain.endsWith(`.${name}`));
  if (!allowed) {
    return failed(
      verified.length
        ? `Resend accepted the key, but ${domain} is not a verified domain in that account. Verified there: ${verified.join(', ')}.`
        : `Resend accepted the key, but no domain is verified in that account yet, so emails from ${domain} would be refused. Verify the domain in Resend first.`
    );
  }
  return ok(`Resend accepted the key, and ${domain} is verified.`);
};

const openai = async ({ apiKey, model, fallbackModel, assistantModel, transcribeModel, baseUrl = env.openai.baseUrl }) => {
  if (!apiKey) return failed('Enter the API key.');

  const lookUp = async (name) => {
    const res = await outside.fetch(`${baseUrl}/models/${encodeURIComponent(name)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    return res.status;
  };

  // Tell Daizo and the bill scan have no fallback: a name the key cannot use
  // is said on save, not found out by the first person who tries them.
  const missingOthers = async () => {
    const names = [...new Set([assistantModel, transcribeModel].filter(Boolean))];
    const missing = [];
    for (const name of names) {
      if ((await lookUp(name).catch(() => 0)) === 404) missing.push(`"${name}"`);
    }
    return missing.length
      ? `It has no access to ${missing.join(' or ')}, so Tell Daizo or the bill scan will not work until the name is changed.`
      : '';
  };

  let status;
  try {
    status = await lookUp(model);
  } catch {
    return unreachable('OpenAI');
  }

  if (status === 401) return failed('OpenAI did not accept this key. Copy it again from OpenAI > API keys.');
  // A key restricted to certain permissions may be refused the model list and
  // still be allowed to write plans.
  if (status === 403) {
    return ok(
      'OpenAI accepted the key.',
      'This key is not allowed to look up models, so the model names could not be checked.'
    );
  }
  if (status >= 500) return failed(`OpenAI answered with an error (${status}). Try again in a moment.`);

  if (status === 404) {
    const fallback = await lookUp(fallbackModel).catch(() => 0);
    if (fallback !== 200) {
      return failed(
        `OpenAI accepted the key, but it has no access to the model "${model}" or to the fallback "${fallbackModel}". Check the names on OpenAI's models page.`
      );
    }
    const others = await missingOthers();
    return ok(
      'OpenAI accepted the key.',
      [`It has no access to the model "${model}", so plans will be written by the fallback "${fallbackModel}".`, others]
        .filter(Boolean)
        .join(' ')
    );
  }
  if (status !== 200) return failed(`OpenAI answered with an error (${status}). Try again in a moment.`);

  const others = await missingOthers();
  return ok(`OpenAI accepted the key, and it can use the model "${model}".`, others || undefined);
};

const R2_REFUSED = new Set(['InvalidAccessKeyId', 'SignatureDoesNotMatch', 'AccessDenied', 'Unauthorized']);

const r2 = async ({ accountId, accessKeyId, secretAccessKey, bucket }) => {
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return failed(
      'Cloudflare R2 needs all four: the account ID, the Access Key ID, the Secret Access Key and the bucket name.'
    );
  }
  // definitions.js refuses such an ID before it gets here; this is the second
  // lock, since the ID becomes part of the address the keys are sent to.
  if (!/^[a-f0-9]{32}$/i.test(accountId)) return failed('The account ID is 32 letters and numbers.');

  try {
    await outside.r2PutAndRemove({ accountId, accessKeyId, secretAccessKey, bucket });
  } catch (err) {
    // The S3 client reports what R2 answered as a code and an HTTP status;
    // anything without one never reached R2.
    const status = err?.$metadata?.httpStatusCode;
    const code = err?.name || err?.Code || '';
    if (code === 'NoSuchBucket' || status === 404) {
      return failed(`Cloudflare R2 has no bucket called "${bucket}" in this account.`);
    }
    if (R2_REFUSED.has(code) || status === 401 || status === 403) {
      return failed(
        'Cloudflare R2 did not accept these keys. Check that they come from the same account, and that the token has Object Read & Write on this bucket.'
      );
    }
    if (status) return failed(`Cloudflare R2 answered with an error (${status}). Try again in a moment.`);
    return unreachable('Cloudflare R2');
  }
  return ok('Cloudflare R2 accepted the keys, and files can be stored in the bucket.');
};

const stream = async ({ apiKey, apiSecret }) => {
  if (!apiKey || !apiSecret) return failed('Stream needs both the key and the secret.');

  try {
    await outside.streamApp(apiKey, apiSecret);
  } catch (err) {
    // Stream answers a wrong key or secret with 401 or 403. Anything else is
    // the network or Stream itself.
    const status = err?.metadata?.responseCode ?? err?.status ?? err?.response?.status;
    if (status === 401 || status === 403 || /signature|api[_ ]?key|unauthori[sz]ed|forbidden/i.test(err?.message || '')) {
      return failed('Stream did not accept this key and secret. Copy both again from the app\'s App Access Keys.');
    }
    return unreachable('Stream');
  }
  return ok('Stream accepted the key and the secret.');
};

// One cheap geocoding request. Geoapify answers a wrong key with 401, and a
// key over its daily allowance with 429: both must not be saved.
const geoapify = async ({ apiKey, baseUrl = env.geoapify.baseUrl }) => {
  if (!apiKey) return failed('Enter the API key.');

  let res;
  try {
    const url = new URL('/v1/geocode/search', baseUrl);
    url.search = new URLSearchParams({ text: 'Paris', type: 'city', limit: '1', format: 'json', apiKey });
    res = await outside.fetch(url.toString());
  } catch {
    return unreachable('Geoapify');
  }

  if (res.status === 401 || res.status === 403) {
    return failed('Geoapify did not accept this key. Copy it again from the project page on My Projects.');
  }
  if (res.status === 429) {
    return failed('Geoapify accepted the key, but this project has used up its allowance for today. Try again tomorrow, or raise the plan.');
  }
  if (!res.ok) return failed(`Geoapify answered with an error (${res.status}). Try again in a moment.`);
  return ok('Geoapify accepted the key.');
};

// One autocomplete request. A refused key (wrong, not allowed for Places API
// (New), or called from an IP address the key does not list) answers 403;
// Google's message names the calling IP address, which is shown as it is.
const googlePlaces = async ({ apiKey, baseUrl = env.googlePlaces.baseUrl }) => {
  if (!apiKey) return failed('Enter the API key.');

  let res;
  try {
    res = await outside.fetch(new URL('/v1/places:autocomplete', baseUrl).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey },
      body: JSON.stringify({ input: 'Goa', languageCode: 'en' }),
    });
  } catch {
    return unreachable('Google');
  }

  if (res.ok) return ok('Google accepted the key.');
  let message = '';
  try {
    message = String((await res.json())?.error?.message || '').slice(0, 300);
  } catch {
    message = '';
  }
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    return failed(`Google did not accept this key${message ? `: ${message}` : '.'}`);
  }
  if (res.status === 429) return failed('Google accepted the key, but the project is over its quota. Try again later.');
  return failed(`Google answered with an error (${res.status}). Try again in a moment.`);
};

// Google has nothing to ask: a client ID is only proven when a phone signs in
// with it. What can be checked is that each one has the shape of a client ID,
// which definitions.js already does.
const google = async (values) => {
  const given = Object.values(values).filter(Boolean);
  if (given.length === 0) return failed('Enter at least one client ID.');
  return ok(
    'The client IDs look right.',
    'They can only be proven by signing in from an app version that was built with them.'
  );
};

// Apple has no "is this key good" question. What it does have: a push to a
// phone that does not exist is refused for the key first and for the phone
// second, so "BadDeviceToken" means the key, the Key ID, the Team ID and the
// bundle ID were all accepted, and nothing reached anybody.
const APNS_REFUSALS = {
  InvalidProviderToken:
    'Apple did not accept the key. Check the Key ID and the Team ID, and that this key has Apple Push Notifications service turned on.',
  TopicDisallowed: 'Apple does not let this key send to this bundle ID. Check the bundle ID, and that the key is from the same team as the app.',
  BadTopic: 'Apple does not know this bundle ID. Check it is written exactly as in Xcode.',
  DeviceTokenNotForTopic: 'Apple does not know this bundle ID. Check it is written exactly as in Xcode.',
  Forbidden: 'Apple refused the key. Check that it has Apple Push Notifications service turned on.',
};

const apns = async (values) => {
  if (!values.keyId || !values.teamId || !values.privateKey || !values.bundleId) {
    return failed('Enter the Key ID, the Team ID, the key file and the bundle ID.');
  }
  const cfg = apnsClient.configFrom(values);
  if (!cfg) return failed('That is not an Apple push key. Paste the whole .p8 file, including its BEGIN and END lines.');

  const answer = await apnsClient.probe(cfg);
  if (answer.ok) {
    return ok(
      `Apple accepted the key (${cfg.environment}).`,
      'A real iPhone call is the only full proof: ring an iPhone that has the new app version.'
    );
  }
  if (answer.reason === 'Timeout' || answer.reason === 'Unreachable') return unreachable('Apple');
  return failed(APNS_REFUSALS[answer.reason] || `Apple refused the key (${answer.reason}).`);
};

// A key Firebase accepts and that may read sign-in accounts, which is what
// checking a phone sign-in needs. The calls go through firebaseAuth.outside,
// which tests replace like the ones above.
const firebase = async ({ serviceAccount }) => {
  if (!serviceAccount) return failed('Paste the service account key file.');
  const account = firebaseAuth.parseServiceAccount(serviceAccount);
  if (account.error) return failed(account.error);

  try {
    await firebaseAuth.outside.probe(account);
  } catch (err) {
    const code = String(err?.code || '');
    if (code === 'app/invalid-credential' || code === 'auth/invalid-credential' || /invalid_grant|invalid jwt|private key/i.test(err?.message || '')) {
      return failed('Firebase did not accept this key. It may have been deleted: make a new one under Project settings > Service accounts.');
    }
    if (code === 'auth/insufficient-permission' || code === 'auth/project-not-found') {
      return failed(`This key may not read sign-ins in project ${account.projectId}. Use the key of the "firebase-adminsdk" service account.`);
    }
    return unreachable('Firebase');
  }
  return ok(`Firebase accepted the key for project ${account.projectId}.`);
};

// Sign in with Apple key: Apple is asked to swap a made-up code. It says the
// code is wrong when it accepted the key, and names the client when it did not.
const appleSignIn = async (values) => {
  if (!values.keyId || !values.teamId || !values.privateKey) {
    return failed('Fill in the Key ID, the Team ID and the key file.');
  }
  const cfg = appleRevoke.configFrom(values);
  if (!cfg) return failed('This is not a .p8 key file. Copy all of it, including the BEGIN and END lines.');
  try {
    const answer = await appleRevoke.probe(cfg);
    if (answer === 'refused') {
      return failed(
        'Apple did not accept this key for com.daizo.app. Check the Key ID and Team ID, and that Sign in with Apple is ticked on the key.'
      );
    }
    return ok(`Apple accepted the key for ${cfg.clientId}.`);
  } catch {
    return unreachable('Apple');
  }
};

// RevenueCat only ever calls us, so there is nothing to ask it: the packs are
// read back to show what each product will add.
const revenuecat = async ({ webhookAuth, packs }) => {
  if (!webhookAuth) return failed('Enter the Authorization header value.');
  const parsed = revenuecatPacks(packs);
  if (!parsed.size) return failed('Add at least one credit pack, as product_id=credits.');
  const list = [...parsed].map(([product, credits]) => `${product}: ${credits} credits`).join(', ');
  return ok(
    `Saved. ${list}.`,
    'RevenueCat is checked when it sends an event: use "Send test event" on the webhook in RevenueCat.'
  );
};

// MSG91 has no free "is this key right" call, and sending a real SMS from the
// panel would cost money and reach a stranger: the settings are read back,
// and the first code sent from the app is the real check.
const msg91 = async ({ authKey, templateId, countries, testNumbers }) => {
  if (!authKey) return failed('Enter the Auth Key.');
  if (!templateId) return failed('Enter the OTP template ID.');
  const tests = msg91TestNumbers(testNumbers);
  const open = String(countries || '91')
    .split(',')
    .map((code) => `+${code.trim()}`)
    .join(', ');
  return ok(
    `Saved. Phone sign-in is open to ${open}${tests.size ? `, with ${tests.size} test number${tests.size === 1 ? '' : 's'}` : ''}.`,
    'MSG91 is checked when the first code is sent: sign in with your own number in the app. If no SMS arrives, the server log says what MSG91 answered.'
  );
};

// Amazon Rekognition: lists one collection, which needs a working key and
// costs nothing.
const rekognition = async ({ accessKeyId, secretAccessKey, region }) => {
  if (!accessKeyId || !secretAccessKey) return failed('Enter the access key ID and the secret.');
  const where = region || 'ap-south-1';
  try {
    await rekognitionClient.outside.send({ accessKeyId, secretAccessKey, region: where }, 'ListCollections', { MaxResults: 1 });
  } catch (err) {
    const name = err?.name || '';
    if (/UnrecognizedClient|InvalidSignature|InvalidClientTokenId|SignatureDoesNotMatch/.test(name)) {
      return failed('AWS does not recognise this access key and secret. Copy both again.');
    }
    if (/AccessDenied/.test(name)) {
      return failed('The key works, but its user may not use Rekognition. Add the Rekognition permissions to the user.');
    }
    console.error(`[integrations] Amazon Rekognition check in ${where} failed: ${name} ${err?.message || ''}`);
    return unreachable('Amazon Rekognition');
  }
  return ok(`Connected to Amazon Rekognition in ${where}. Face Scan uses it from now on.`);
};

module.exports = { outside, resend, openai, r2, stream, geoapify, googlePlaces, apns, google, firebase, msg91, appleSignIn, revenuecat, rekognition };
