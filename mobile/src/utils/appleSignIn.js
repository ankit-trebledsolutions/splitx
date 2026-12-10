import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

// Sign in with Apple (iPhone only). Apple App Review guideline 4.8: an app
// that offers Google sign-in must offer Sign in with Apple as well.
//
// Resolves to what POST /auth/apple takes. The server checks identityToken
// with Apple and keeps authorizationCode so it can revoke the sign-in when the
// account is deleted. Apple sends the name and email only the first time.
const AppleAuthentication =
  Platform.OS === 'ios' && requireOptionalNativeModule('ExpoAppleAuthentication')
    ? require('expo-apple-authentication')
    : null;

export const appleSignInAvailable = () =>
  AppleAuthentication ? AppleAuthentication.isAvailableAsync().catch(() => false) : Promise.resolve(false);

export const signInWithApple = async () => {
  if (!AppleAuthentication) {
    const err = new Error('Sign in with Apple is not available on this phone.');
    throw err;
  }
  try {
    const credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
    });
    const given = credential.fullName?.givenName ?? '';
    const family = credential.fullName?.familyName ?? '';
    return {
      identityToken: credential.identityToken,
      authorizationCode: credential.authorizationCode,
      fullName: [given, family].filter(Boolean).join(' ') || undefined,
      email: credential.email ?? undefined,
    };
  } catch (err) {
    if (err?.code === 'ERR_REQUEST_CANCELED' || err?.code === 'ERR_CANCELED') {
      const cancelled = new Error('Cancelled');
      cancelled.cancelled = true;
      throw cancelled;
    }
    throw err;
  }
};
