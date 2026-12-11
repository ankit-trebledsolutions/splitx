const mongoose = require('mongoose');

/**
 * What a web search found for a trip, shared by everyone going to the same
 * city on the same dates: Tell Daizo's events and concerts (Rishi's brief,
 * 11 Dec: cache per city and date range for 6 hours). These are OpenAI web
 * search results, not Google Maps content, so keeping them a while is allowed.
 * Rows expire on their own (TTL index on expiresAt).
 */
const webSearchCacheSchema = new mongoose.Schema(
  {
    // `events|<city>|<from>|<to>`
    key: { type: String, required: true, unique: true },
    results: { type: [mongoose.Schema.Types.Mixed], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

webSearchCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('WebSearchCache', webSearchCacheSchema);
