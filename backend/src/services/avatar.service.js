const sharp = require('sharp');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const storage = require('../storage');

/**
 * Profile photos (Dec 2026): a person's own picture, chosen at sign-up (when
 * they like) or later from their profile. Every member who shares a group or
 * a chat with them sees it, and so does the admin panel.
 *
 * The photo is put the right way up, cropped to a square and shrunk to at
 * most AVATAR_MAX_SIDE (Rishi, 12 Dec: up to 1080 pixels, and a small photo
 * is never blown up), then saved as a JPEG: no camera metadata
 * (where the photo was taken stays on the phone). `avatar` is its address;
 * `avatarFile` is where it is stored, so the old one can be deleted when it is
 * replaced or the account goes. A picture from Google sign-in has no
 * `avatarFile`: nothing of ours to delete.
 */

const AVATAR_MAX_SIDE = 1080;
const AVATAR_FOLDER = 'avatars';

const removeFile = (file) => (file?.key ? storage.remove(file.key, file.provider) : Promise.resolve());

const currentFile = async (userId) => (await User.findById(userId).select('+avatarFile').lean())?.avatarFile ?? null;

// PUT /users/me/avatar (multipart "photo"). Resolves to the updated user.
const setAvatar = async (userId, file) => {
  if (!file?.buffer) throw ApiError.badRequest('Choose a photo to upload');
  let jpeg;
  try {
    const input = { failOn: 'none', limitInputPixels: 80 * 1000 * 1000 };
    // The square's side: the photo's shorter side, at most 1080. Turning the
    // photo upright swaps width and height, which does not change the shorter one.
    const { width, height } = await sharp(file.buffer, input).metadata();
    const side = Math.min(width || AVATAR_MAX_SIDE, height || AVATAR_MAX_SIDE, AVATAR_MAX_SIDE);
    jpeg = await sharp(file.buffer, input)
      .rotate()
      .resize(side, side, { fit: 'cover', position: 'attention', withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
  } catch {
    throw ApiError.badRequest('That file could not be read as a photo');
  }
  const previous = await currentFile(userId);
  const stored = await storage.upload(
    { buffer: jpeg, mimetype: 'image/jpeg', originalname: 'avatar.jpg', size: jpeg.length },
    { folder: AVATAR_FOLDER }
  );
  let user;
  try {
    user = await User.findByIdAndUpdate(
      userId,
      { $set: { avatar: stored.url, avatarFile: { key: stored.key, provider: stored.provider } } },
      { new: true }
    );
  } catch (err) {
    await removeFile(stored);
    throw err;
  }
  if (!user) {
    await removeFile(stored);
    throw ApiError.notFound('Account not found');
  }
  // storage.remove never throws, and the new photo is already in place.
  await removeFile(previous);
  return user;
};

// DELETE /users/me/avatar: back to initials. Resolves to the updated user.
const removeAvatar = async (userId) => {
  const previous = await currentFile(userId);
  const user = await User.findByIdAndUpdate(userId, { $set: { avatar: null, avatarFile: null } }, { new: true });
  if (!user) throw ApiError.notFound('Account not found');
  await removeFile(previous);
  return user;
};

module.exports = { setAvatar, removeAvatar, removeFile, currentFile, AVATAR_MAX_SIDE };
