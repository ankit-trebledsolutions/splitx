const mongoose = require('mongoose');

/**
 * One bill scan (POST /expenses/receipt/scan): who, when, whether it read
 * anything and what it cost. No photo and nothing read from it: the photo is
 * only ever in memory. Removed by Mongo after 30 days.
 *
 * Also how the scans of a day are counted (OpenAI card, "Bill scans per
 * person, per day").
 */
const receiptScanLogSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    ok: { type: Boolean, default: false },
    error: { type: String, default: null },
    ms: { type: Number, default: null },
    // OpenAI, in US dollars (utils/openaiPrices).
    usd: { type: Number, default: null },
    inputTokens: { type: Number, default: null },
    outputTokens: { type: Number, default: null },
    model: { type: String, default: null },
  },
  { timestamps: true }
);

receiptScanLogSchema.index({ user: 1, createdAt: -1 });
receiptScanLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

module.exports = mongoose.model('ReceiptScanLog', receiptScanLogSchema);
