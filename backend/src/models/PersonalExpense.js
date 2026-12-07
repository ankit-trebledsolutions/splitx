const mongoose = require('mongoose');

/**
 * A "Just me" expense: money the owner spent that belongs to no group. Kept
 * apart from group expenses on purpose, so no group list, balance, chat card,
 * notification or admin group view can ever pick one up: they all read the
 * Expense collection. Only the owner can read, change or delete one.
 */
const personalExpenseSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    // Made with Tell Daizo, from the phone or the watch ("Set by Rishi 🎙 from
    // his watch"). Null for everything made on a screen.
    via: { type: String, enum: ['phone', 'watch', null], default: null },
    amount: { type: Number, required: true, min: 0.01 },
    description: { type: String, required: true, trim: true, maxlength: 200 },
    // A free key (see utils/spendingRules CATEGORIES), so a new category needs
    // no server release.
    category: { type: String, trim: true, lowercase: true, maxlength: 30, default: 'general' },
    // When it was spent. The app's "Today ▾" can move it to another day.
    date: { type: Date, default: Date.now },
    paidWith: { type: String, enum: ['upi', 'card', 'cash', 'other', null], default: null },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    // A photo of the bill, uploaded the way gallery photos are.
    receipt: { type: String, trim: true, maxlength: 1000, default: null },
    // "Repeat every month": a copy of this expense is made on `dayOfMonth`
    // each month (see spendingSweep.service). `nextAt` is when the next copy
    // is due and `tz` where the owner is, both the server's bookkeeping.
    repeat: {
      type: new mongoose.Schema(
        {
          every: { type: String, enum: ['month'], default: 'month' },
          dayOfMonth: { type: Number, min: 1, max: 31, required: true },
          tz: { type: String, default: 'Asia/Kolkata' },
          nextAt: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    // On a copy made by a repeat: the expense it was copied from.
    repeatOf: { type: mongoose.Schema.Types.ObjectId, ref: 'PersonalExpense', default: null, index: true },
  },
  { timestamps: true }
);

// My spending for a month, newest first.
personalExpenseSchema.index({ owner: 1, date: -1, createdAt: -1 });
// The sweep's query: repeats that are due.
personalExpenseSchema.index({ 'repeat.nextAt': 1 });

personalExpenseSchema.set('toJSON', {
  transform(_doc, ret) {
    // The same shape the app reads for group expenses: no group, its own kind.
    ret.kind = 'personal';
    ret.group = null;
    if (ret.repeat) ret.repeat = { every: ret.repeat.every, dayOfMonth: ret.repeat.dayOfMonth };
    return ret;
  },
});

module.exports = mongoose.model('PersonalExpense', personalExpenseSchema);
