/**
 * Makes it impossible for a test or the smoke script to touch anything real.
 *
 * backend/.env points at the live database, the live file bucket and real API keys,
 * and src/config/env.js loads it the moment anything under src/ is required.
 * So this file must be the FIRST statement of every test file and script that
 * runs backend code:
 *
 *   require('../testkit/safeEnv');
 *
 * What it does, in order:
 *  1. Moves the process out of backend/. dotenv only looks for .env in the
 *     current directory, so from the OS temp folder it finds none.
 *  2. Overwrites every variable that names an outside service with a local or
 *     blank value, including ones the shell may have exported (a real
 *     OPENAI_API_KEY, for instance).
 *  3. Exports assertSafe(env), to call right after requiring src/config/env:
 *     the last check before anything connects anywhere.
 *
 * Deliberately not loaded with `node --test --require`: a preload also runs in
 * the test runner's parent process, where the chdir would move test discovery
 * into the temp folder. It lives outside test/ because the runner executes
 * every file in there as a test.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

process.chdir(os.tmpdir());
if (fs.existsSync(path.join(process.cwd(), '.env'))) {
  throw new Error(`safeEnv: ${process.cwd()} contains a .env file that dotenv would load. Remove it first.`);
}

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/splix_test',
  JWT_SECRET: 'test-only-secret',
  STREAM_API_KEY: 'test-stream-key',
  STREAM_API_SECRET: 'test-stream-secret',
  R2_ACCOUNT_ID: '',
  R2_ACCESS_KEY_ID: '',
  R2_SECRET_ACCESS_KEY: '',
  R2_BUCKET: '',
  MEDIA_BASE_URL: '',
  RESEND_API_KEY: '',
  // Pushes are never really sent from a test (fetch is stubbed); blank all the same.
  EXPO_ACCESS_TOKEN: '',
  // No Apple push key: iPhone calls are never sent to Apple from a test. Tests
  // that need one hand the client a throwaway key of their own.
  APNS_KEY_ID: '',
  APNS_TEAM_ID: '',
  APNS_PRIVATE_KEY: '',
  APNS_KEY_FILE: '',
  APNS_BUNDLE_ID: '',
  APNS_ENVIRONMENT: '',
  // Locks nothing real: only what the tests themselves store.
  SETTINGS_ENCRYPTION_KEY: 'test-only-settings-key-0123456789abcdef',
  // Not a key: the fake OpenAI server (scripts/fake-openai.js) reads it as the scenario to play.
  OPENAI_API_KEY: 'fake-ok',
  // Port 9 is "discard": nothing answers there. Tests point this at their own fake server.
  OPENAI_BASE_URL: 'http://127.0.0.1:9/v1',
  OPENAI_TIMEOUT_MS: '1500',
  // Same idea for the places provider: scripts/fake-geoapify.js plays the scenario named by the "key".
  GEOAPIFY_API_KEY: 'fake-ok',
  GEOAPIFY_BASE_URL: 'http://127.0.0.1:9',
  GEOAPIFY_TIMEOUT_MS: '1500',
  // No Google Places key: searches run on the fake Geoapify unless a test sets
  // one and stubs googlePlaces.service's outside.fetch.
  GOOGLE_PLACES_API_KEY: '',
  GOOGLE_PLACES_BASE_URL: 'http://127.0.0.1:9',
  GOOGLE_PLACES_TIMEOUT_MS: '1500',
  // No face service: Face Scan answers "not available" unless a test points
  // env.faceScan.serviceUrl at its own fake (scripts/fake-face.js).
  FACE_SERVICE_URL: '',
  FACE_SERVICE_TIMEOUT_MS: '1500',
  FACE_SCAN_WORKER: 'off',
  // Amazon Rekognition: no key, so nothing reaches AWS. Tests stub rekognition.client's outside.
  AWS_REKOGNITION_ACCESS_KEY_ID: '',
  AWS_REKOGNITION_SECRET_ACCESS_KEY: '',
  // Phone sign-in: no Firebase key, so nothing can reach Firebase. Tests that
  // need one stub firebaseAuth.service's outside calls.
  FIREBASE_SERVICE_ACCOUNT: '',
  // MSG91: no key, so no SMS. Tests stub msg91.service's outside.call.
  MSG91_AUTH_KEY: '',
  MSG91_TEMPLATE_ID: '',
  MSG91_TEST_NUMBERS: '',
  APPLE_SIGNIN_KEY_ID: '',
  APPLE_SIGNIN_TEAM_ID: '',
  APPLE_SIGNIN_PRIVATE_KEY: '',
  // Tell Daizo: tests stub the OpenAI calls (outside) in
  // speech.service and assistantBrain.service.
  REVENUECAT_WEBHOOK_AUTH: '',
  REVENUECAT_PACKS: '',
  // The plist's Google client ID is accepted by default; tests choose their own.
  GOOGLE_FIREBASE_IOS_CLIENT_ID: '',
});

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

const isLocal = (uri) => {
  try {
    return LOCAL_HOSTS.has(new URL(uri).hostname);
  } catch {
    // A URI the parser rejects (several hosts, say) is not provably local.
    return false;
  }
};

const assertSafe = (env) => {
  if (env.nodeEnv !== 'test') {
    throw new Error(`safeEnv: NODE_ENV is "${env.nodeEnv}", expected "test"`);
  }
  if (!isLocal(env.mongoUri)) {
    throw new Error('safeEnv: MONGODB_URI does not point at this machine. Refusing to run.');
  }
  if (!isLocal(env.openai.baseUrl)) {
    throw new Error('safeEnv: OPENAI_BASE_URL does not point at this machine. Refusing to run.');
  }
  if (!isLocal(env.geoapify.baseUrl)) {
    throw new Error('safeEnv: GEOAPIFY_BASE_URL does not point at this machine. Refusing to run.');
  }
  if (!isLocal(env.googlePlaces.baseUrl)) {
    throw new Error('safeEnv: GOOGLE_PLACES_BASE_URL does not point at this machine. Refusing to run.');
  }
  // Optional like the service itself; a test may point it at a local fake.
  const faceServiceUrl = env.faceScan?.serviceUrl;
  if (faceServiceUrl && !isLocal(faceServiceUrl)) {
    throw new Error('safeEnv: FACE_SERVICE_URL does not point at this machine. Refusing to run.');
  }
};

module.exports = { assertSafe, isLocal };
