const mongoose = require('mongoose');

/**
 * What a web page said about itself when someone shared it in a chat, kept for
 * 7 days so the same link shared again (or shown on many phones) is fetched
 * once. A page that gave nothing usable is remembered as `ok: false` for an
 * hour, so a dead link is not fetched again on every phone.
 *
 * `image` is our own small copy of the page's picture (see
 * services/linkPreview.service.js), never the site's address: members' phones
 * never contact the site just to draw the card. The copy outlives this row,
 * because messages saved with the card keep pointing at it.
 */
const linkPreviewSchema = new mongoose.Schema(
  {
    // Without its #part: the same page whatever part of it was linked.
    url: { type: String, required: true, maxlength: 2000, unique: true },
    ok: { type: Boolean, default: false },
    kind: { type: String, enum: ['web', 'youtube', 'instagram'], default: 'web' },
    title: { type: String, maxlength: 300, default: '' },
    description: { type: String, maxlength: 500, default: '' },
    siteName: { type: String, maxlength: 100, default: '' },
    image: { type: String, maxlength: 2000, default: '' },
    imageWidth: { type: Number, default: 0 },
    imageHeight: { type: Number, default: 0 },
    // Removed by MongoDB from this moment on.
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

linkPreviewSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('LinkPreview', linkPreviewSchema);
