const asyncHandler = require('../utils/asyncHandler');
const authService = require('../services/auth.service');
const avatarService = require('../services/avatar.service');
const accountDeletion = require('../services/accountDeletion.service');

// The signed-in person's own account. One made by phone number keeps a
// stand-in name until Complete Profile ("Daizo user", what others would see);
// its owner gets an empty name, so the name box starts blank (needsName: true).
const ownView = (user) => {
  const json = typeof user?.toJSON === 'function' ? user.toJSON() : user;
  if (json?.needsName) json.name = '';
  return json;
};

// Creates the account and emails a code; no session until verifyEmail.
const register = asyncHandler(async (req, res) => {
  const data = await authService.register(req.body);
  res.status(201).json({ success: true, data });
});

const verifyEmail = asyncHandler(async (req, res) => {
  const { user, token } = await authService.verifyEmail(req.body.email, req.body.otp);
  res.json({ success: true, data: { user: ownView(user), token } });
});

const resendCode = asyncHandler(async (req, res) => {
  const data = await authService.resendCode(req.body.email, req.body.purpose);
  res.json({ success: true, data });
});

const login = asyncHandler(async (req, res) => {
  const { user, token } = await authService.login(req.body);
  res.json({ success: true, data: { user: ownView(user), token } });
});

// One endpoint serves both Google sign-up and sign-in.
const googleLogin = asyncHandler(async (req, res) => {
  const { user, token } = await authService.loginWithGoogle(req.body.idToken, { intent: req.body.intent });
  res.json({ success: true, data: { user: ownView(user), token } });
});

// DELETE /users/me: the person deletes their own account. Same answer
// whatever happened with Apple and Firebase (that goes to the server log).
const deleteMe = asyncHandler(async (req, res) => {
  await accountDeletion.deleteOwnAccount(req.user._id, { authorizationCode: req.body?.authorizationCode });
  res.json({ success: true });
});

const appleLogin = asyncHandler(async (req, res) => {
  const { user, token } = await authService.loginWithApple(req.body);
  res.json({ success: true, data: { user: ownView(user), token } });
});

// Phone-number sign-in and sign-up in one, like Google: { user, token }.
const phoneLogin = asyncHandler(async (req, res) => {
  const { user, token } = await authService.loginWithPhone(req.body);
  res.json({ success: true, data: { user: ownView(user), token } });
});

// MSG91 texts a sign-in code: { phone, length, expiresIn, retryAfter, resendAfter }.
const sendPhoneCode = asyncHandler(async (req, res) => {
  const sent = await authService.sendPhoneCode(req.body.phone);
  res.json({ success: true, data: sent });
});

// A signed-in person confirms a number by SMS and adds it to their account.
const linkPhone = asyncHandler(async (req, res) => {
  const user = await authService.linkPhone(req.user._id, req.body);
  res.json({ success: true, data: { user: ownView(user) } });
});

const me = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { user: ownView(req.user) } });
});

const updateMe = asyncHandler(async (req, res) => {
  const user = await authService.updateProfile(req.user._id, req.body);
  res.json({ success: true, data: { user: ownView(user) } });
});

// PUT /users/me/avatar and DELETE /users/me/avatar: your own profile photo.
const setAvatar = asyncHandler(async (req, res) => {
  const user = await avatarService.setAvatar(req.user._id, req.file);
  res.json({ success: true, data: { user: ownView(user) } });
});
const removeAvatar = asyncHandler(async (req, res) => {
  const user = await avatarService.removeAvatar(req.user._id);
  res.json({ success: true, data: { user: ownView(user) } });
});

const inviteCode = asyncHandler(async (req, res) => {
  const data = await authService.getInviteCode(req.user._id);
  res.json({ success: true, data });
});

const forgotPassword = asyncHandler(async (req, res) => {
  const data = await authService.forgotPassword(req.body.email);
  res.json({ success: true, data });
});

const verifyOtp = asyncHandler(async (req, res) => {
  const data = await authService.verifyOtp(req.body.email, req.body.otp);
  res.json({ success: true, data });
});

const resetPassword = asyncHandler(async (req, res) => {
  const data = await authService.resetPassword(req.body.resetToken, req.body.password);
  res.json({ success: true, data });
});

module.exports = {
  register,
  verifyEmail,
  resendCode,
  login,
  googleLogin,
  appleLogin,
  deleteMe,
  phoneLogin,
  sendPhoneCode,
  linkPhone,
  me,
  updateMe,
  setAvatar,
  removeAvatar,
  inviteCode,
  forgotPassword,
  verifyOtp,
  resetPassword,
};
