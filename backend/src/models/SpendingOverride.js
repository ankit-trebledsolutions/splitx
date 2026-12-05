const mongoose = require('mongoose');

/**
 * "Change the category just for you" (screen 6): the category one person's
 * share of a group expense counts under in their own spending. The group
 * expense and everyone else's spending are untouched.
 */
const spendingOverrideSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    expense: { type: mongoose.Schema.Types.ObjectId, required: true },
    category: { type: String, trim: true, lowercase: true, maxlength: 30, required: true },
  },
  { timestamps: true }
);

spendingOverrideSchema.index({ user: 1, expense: 1 }, { unique: true });

module.exports = mongoose.model('SpendingOverride', spendingOverrideSchema);
