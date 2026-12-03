// Google Sign-In client IDs — from Google Cloud Console → APIs & Services →
// Credentials. These are public identifiers that ship inside the app (not
// secrets), so it's fine to keep them here. Paste yours below.
//
//   WEB client ID     → required on EVERY platform. The native sign-in library
//                       uses it to mint the ID token, and the backend verifies
//                       tokens against it.
//   iOS client ID     → only needed when you build for iOS.
//   Android client ID → NOT used in code at all. Google recognises the Android
//                       app by package name (com.splity.app) + the SHA-1 of
//                       the keystore that signs it, which you register in the
//                       Cloud Console instead of pasting anywhere.
export const GOOGLE_WEB_CLIENT_ID = '767903745715-rt5tekcspo8sqelt02qhc5ivrrmgjmms.apps.googleusercontent.com';
// The iOS client ID above belongs to the old bundle ID (com.splity.app); the
// iPhone app is com.daizo.app. Until a client ID for com.daizo.app is created
// in Google Cloud and pasted above (and into app.json's iosUrlScheme), Google
// sign-in on iPhone says it is coming instead of failing. Then set this true.
export const GOOGLE_SIGNIN_READY_IOS = false;
export const COMING_SOON_TITLE = 'Coming soon';
export const GOOGLE_COMING_SOON =
  'Google sign-in on iPhone is coming in the next update. For now, please use your email and password.';
export const APPLE_COMING_SOON =
  'Sign in with Apple is coming in the next update. For now, please use your email and password.';

export const GOOGLE_IOS_CLIENT_ID = '767903745715-drmqg33t25j26vt5prfjtrkjeiqi75k9.apps.googleusercontent.com';
