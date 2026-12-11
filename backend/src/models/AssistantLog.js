const mongoose = require('mongoose');

/**
 * One Tell Daizo command: who, when, what kind, whether it worked and what it
 * cost. No audio and no words (spec rule 3): the transcript lives only with the
 * draft, in memory, for 10 minutes. Removed by Mongo after 30 days.
 *
 * Also how the free commands of a day are counted (spec rule 6).
 */
const assistantLogSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', default: null },
    input: { type: String, enum: ['voice', 'text'], required: true },
    via: { type: String, enum: ['phone', 'watch'], default: 'phone' },
    kinds: { type: [String], default: [] },
    ok: { type: Boolean, default: false },
    error: { type: String, default: null },
    committed: { type: Number, default: 0 },
    // Paid with a credit because the free ones of the day were used up.
    charged: { type: Boolean, default: false },
    ms: { type: Number, default: null },
    audioSeconds: { type: Number, default: null },
    // OpenAI, in US dollars (utils/openaiPrices): speech to text, understanding.
    speechUsd: { type: Number, default: null },
    brainUsd: { type: Number, default: null },
    inputTokens: { type: Number, default: null },
    outputTokens: { type: Number, default: null },
    // Of the output tokens, how many the model spent thinking.
    reasoningTokens: { type: Number, default: null },
    // How long each part took, to see where the time goes (Rishi's brief,
    // 12 Dec 2026: under 2 seconds). ms is the whole command on the server.
    speechMs: { type: Number, default: null },
    brainMs: { type: Number, default: null },
    // The "Tell Daizo thinking" setting the command ran with.
    effort: { type: String, default: null },
    model: { type: String, default: null },
  },
  { timestamps: true }
);

assistantLogSchema.index({ user: 1, createdAt: -1 });
assistantLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

module.exports = mongoose.model('AssistantLog', assistantLogSchema);
