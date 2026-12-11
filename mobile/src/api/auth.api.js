import client from './client';

export const registerRequest = async (payload) => {
  const { data } = await client.post('/auth/register', payload);
  return data.data;
};

// The emailed sign-up code. Success returns { user, token }, like logging in.
export const verifyEmailRequest = async (email, otp) => {
  const { data } = await client.post('/auth/verify-email', { email, otp });
  return data.data;
};

// purpose: 'verify-email' | 'reset-password'
export const resendCodeRequest = async (email, purpose) => {
  const { data } = await client.post('/auth/resend-code', { email, purpose });
  return data.data;
};

export const loginRequest = async (payload) => {
  const { data } = await client.post('/auth/login', payload);
  return data.data;
};

// Exchanges a Google ID token for our own { user, token } — signs up or logs in.
// Sign in with Apple: { identityToken, authorizationCode, fullName, email }.
// Same answer as Google: { user, token }.
export const appleLoginRequest = async (credential) => {
  const { data } = await client.post('/auth/apple', credential);
  return data.data;
};

// ---- Phone number (MSG91, on our server) ----
// `phone` is the full number with country code, e.g. "+919876543210".
// Texts a code. Resolves to { phone, length, expiresIn, retryAfter } (seconds).
export const phoneSendCodeRequest = async (phone) => {
  const { data } = await client.post('/auth/phone/send-code', { phone });
  return data.data ?? data ?? {};
};

// Checks the code and signs up or logs in by the number. Resolves to { user, token }.
export const phoneLoginRequest = async (phone, code) => {
  const { data } = await client.post('/auth/phone', { phone, code });
  return data.data;
};

// The same login with a code, by email instead of SMS: for people outside
// India and for anyone whose SMS does not arrive. Resolves to { length, retryAfter }.
export const emailSendCodeRequest = async (email) => {
  const { data } = await client.post('/auth/email/send-code', { email });
  return data.data ?? data ?? {};
};

// Checks the emailed code and signs up or logs in by the email. Resolves to { user, token }.
export const emailCodeLoginRequest = async (email, code) => {
  const { data } = await client.post('/auth/email/code', { email, code });
  return data.data;
};

// Signed in already: confirms a number and adds it to this account. Resolves to { user }.
export const phoneLinkRequest = async (phone, code) => {
  const { data } = await client.post('/auth/phone/link', { phone, code });
  return data.data ?? {};
};

// intent 'login' (the Log in screen): somebody new gets NO_ACCOUNT instead of
// a new account, so the screen can ask first. 'signup' makes one.
export const googleLoginRequest = async (idToken, intent) => {
  const { data } = await client.post('/auth/google', { idToken, ...(intent ? { intent } : {}) });
  return data.data;
};

// The person's own invite code (created on first request), e.g. SPLIX-ALEX-482.
export const fetchInviteCode = async () => {
  const { data } = await client.get('/auth/invite-code');
  return data.data.code;
};

export const meRequest = async () => {
  const { data } = await client.get('/auth/me');
  return data.data;
};

// Saves the person's own profile fields: name, username, phone, bio. Returns { user }.
export const updateMeRequest = async (patch) => {
  const { data } = await client.patch('/auth/me', patch);
  return data.data;
};

// Your profile photo (Dec 2026): `file` is { uri, name, type }. The server
// crops it square and shrinks it. Returns { user } with the new `avatar`.
export const uploadAvatarRequest = async (file) => {
  const form = new FormData();
  form.append('photo', { uri: file.uri, name: file.name, type: file.type });
  const { data } = await client.put('/users/me/avatar', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  });
  return data.data;
};

// Back to initials. Returns { user }.
export const removeAvatarRequest = async () => {
  const { data } = await client.delete('/users/me/avatar');
  return data.data;
};

export const forgotPasswordRequest = async (email) => {
  const { data } = await client.post('/auth/forgot-password', { email });
  return data.data;
};

export const verifyOtpRequest = async (email, otp) => {
  const { data } = await client.post('/auth/verify-otp', { email, otp });
  return data.data;
};

export const resetPasswordRequest = async (resetToken, password) => {
  const { data } = await client.post('/auth/reset-password', { resetToken, password });
  return data.data;
};

// Profile → Delete account. Deletes the signed-in account and its data on the server.
export const deleteAccount = async () => {
  // Rajeev's server: DELETE /users/me. Afterwards the old token answers
  // 401 ACCOUNT_DELETED, which signs the phone out like any rejected session.
  const { data } = await client.delete('/users/me');
  return data?.data;
};
