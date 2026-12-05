const mongoose = require('mongoose');

/**
 * One person's monthly budgets (screen 8): a limit per category, the
 * percentage at which Daizo rings, and the monthly summary switch. One
 * document per person, replaced whole by PUT /budgets.
 *
 * `sent` remembers which budget pushes already went out, so each one is sent
 * once per category per month: { month: '2026-12', category: 'food', level: 80 }
 * (level is the ringAt percentage, or 100).
 */
const budgetSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    budgets: [
      {
        _id: false,
        category: { type: String, trim: true, lowercase: true, maxlength: 30, required: true },
        limit: { type: Number, min: 1, max: 1e9, required: true },
      },
    ],
    ringAt: { type: Number, enum: [50, 80, 100], default: 80 },
    monthlySummary: { type: Boolean, default: true },
    // Where the person is, from the app's ?tz=: months and the 9:00 summary
    // are counted there.
    tz: { type: String, default: 'Asia/Kolkata' },
    sent: [
      {
        _id: false,
        month: { type: String, required: true },
        category: { type: String, required: true },
        level: { type: Number, required: true },
      },
    ],
    // The month the last summary push was about ("2026-11"), so it goes once.
    summarySentFor: { type: String, default: null },
  },
  { timestamps: true }
);

budgetSchema.index({ monthlySummary: 1 });

budgetSchema.set('toJSON', {
  transform(_doc, ret) {
    return { budgets: ret.budgets ?? [], ringAt: ret.ringAt ?? 80, monthlySummary: ret.monthlySummary ?? true };
  },
});

module.exports = mongoose.model('Budget', budgetSchema);
