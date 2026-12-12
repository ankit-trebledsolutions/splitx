const mongoose = require('mongoose');

/**
 * The days a Tell Daizo itinerary change touched, exactly as they were before
 * it was applied, so POST /groups/:id/itinerary/undo/:draftId can put them
 * back. Kept 24 hours (TTL index on expiresAt), and used at most once.
 */
const itineraryUndoSchema = new mongoose.Schema(
  {
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true },
    draftId: { type: String, required: true },
    // Who applied the change.
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Each day as a plain copy of its document: _id, dayNumber, title, date, activities.
    days: { type: [mongoose.Schema.Types.Mixed], default: [] },
    // A whole-day change (smart planner, 12 Dec): `days` is every day of the
    // trip, whole documents, and `trip` its { totalDays, startDate } before.
    full: { type: Boolean, default: false },
    trip: { type: mongoose.Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

itineraryUndoSchema.index({ group: 1, draftId: 1 }, { unique: true });
itineraryUndoSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('ItineraryUndo', itineraryUndoSchema);
