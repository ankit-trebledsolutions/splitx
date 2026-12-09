const mongoose = require('mongoose');

const splitSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amount: { type: Number, required: true, min: 0 },
    settled: { type: Boolean, default: false },
    settledAt: { type: Date, default: null },
  },
  { _id: false }
);

const expenseSchema = new mongoose.Schema(
  {
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Group',
      required: true,
      index: true,
    },
    description: { type: String, required: true, trim: true, maxlength: 200 },
    amount: { type: Number, required: true, min: 0.01 },
    paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    splits: {
      type: [splitSchema],
      validate: {
        validator(splits) {
          if (!splits.length) return false;
          const total = splits.reduce((sum, s) => sum + s.amount, 0);
          return Math.abs(total - this.amount) < 0.01;
        },
        message: 'Split amounts must add up to the expense amount',
      },
    },
    // A free key (see utils/spendingRules CATEGORIES), so a new category needs
    // no server release. Apps from before this sent only the older keys.
    category: { type: String, trim: true, lowercase: true, maxlength: 30, default: 'general' },
    date: { type: Date, default: Date.now },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // The bill photo's link (POST /expenses/receipt), shown to the group's members.
    receipt: { type: String, trim: true, maxlength: 1000, default: null },
    // Made with Tell Daizo, from the phone or the watch ("Set by Rishi 🎙 from
    // his watch"). Null for everything made on a screen.
    via: { type: String, enum: ['phone', 'watch', null], default: null },
  },
  { timestamps: true }
);

// A group's list, newest first, read a page at a time.
expenseSchema.index({ group: 1, date: -1, createdAt: -1, _id: -1 });
// My spending: someone's shares of group expenses in a month.
expenseSchema.index({ 'splits.user': 1, date: -1 });

module.exports = mongoose.model('Expense', expenseSchema);
