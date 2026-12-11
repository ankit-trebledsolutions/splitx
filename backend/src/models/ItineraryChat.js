const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

const DAY_SECONDS = 24 * 60 * 60;

/**
 * One message to the AI planner chat (POST /groups/:id/itinerary/ai/chat) and
 * the changes it suggested. Nothing here touches the itinerary: the changes
 * are only written when the member applies them, and then from this row, never
 * from what the app sends back.
 *
 * What the member typed is not kept. The rows also count toward the daily
 * caps, so a row exists for every answer OpenAI may have charged for.
 */
const changeSchema = new mongoose.Schema(
  {
    // "c1", "c2"...: how the app names a change when it applies only some.
    ref: { type: String, required: true },
    action: { type: String, enum: ['add', 'update', 'remove'], required: true },
    day: { type: ObjectId, ref: 'ItineraryDay', required: true },
    // The activity an update or remove is about; null for an add.
    activityId: { type: ObjectId, default: null },
    // The activity as it should read afterwards (for a remove: as it was).
    activity: {
      time: { type: String, default: '' },
      endTime: { type: String, default: '' },
      title: { type: String, default: '' },
      location: { type: String, default: '' },
      icon: { type: String, default: 'location-outline' },
      note: { type: String, default: '' },
    },
  },
  { _id: false }
);

const itineraryChatSchema = new mongoose.Schema(
  {
    group: { type: ObjectId, ref: 'Group', required: true },
    user: { type: ObjectId, ref: 'User', required: true },
    // answered: no changes suggested. proposed: changes waiting for Apply.
    // applying / applied: Apply is running / done. failed: OpenAI was asked
    // (and may have charged) but nothing usable came back, or Apply broke.
    status: {
      type: String,
      enum: ['answered', 'proposed', 'applying', 'applied', 'failed'],
      required: true,
    },
    reply: { type: String, default: '' },
    changes: { type: [changeSchema], default: [] },
    errorCode: { type: String, default: null },
    aiModel: { type: String, default: null },
    usage: {
      inputTokens: { type: Number, default: 0 },
      cachedTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      reasoningTokens: { type: Number, default: 0 },
    },
    // How long OpenAI took, in milliseconds.
    ms: { type: Number, default: null },
    appliedAt: { type: Date, default: null },
    appliedCount: { type: Number, default: 0 },
    // True when Apply took credits (false while the price is 0).
    charged: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// The daily caps count a person's and a group's rows of the last 24 hours.
itineraryChatSchema.index({ user: 1, createdAt: -1 });
itineraryChatSchema.index({ group: 1, createdAt: -1 });
// Kept a month for the cost check, then gone.
itineraryChatSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * DAY_SECONDS });

module.exports = mongoose.model('ItineraryChat', itineraryChatSchema);
