const mongoose = require('mongoose');

/**
 * Where a Google place is, kept after someone picked it so the next person
 * picking it costs no Place Details call. Only the coordinates: Google's terms
 * allow caching latitude and longitude for up to 30 days (and the place ID for
 * ever), not names or addresses. Kept 29 days, then removed by MongoDB.
 */
const placeLocationSchema = new mongoose.Schema(
  {
    placeId: { type: String, required: true, unique: true },
    lat: { type: Number, required: true },
    lon: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: false }
);

placeLocationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('PlaceLocation', placeLocationSchema);
