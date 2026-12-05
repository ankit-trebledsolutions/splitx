const mongoose = require('mongoose');

/**
 * A member's share of an expense from a group that has since been deleted.
 * Deleting a group removes its expenses, but what someone spent stays spent:
 * just before the expenses go, each share is copied here so it keeps counting
 * in that person's My spending, under the group's last name. Never shown to
 * anyone but `user`.
 */
const spendingShareSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // The deleted expense's id, so a category changed "just for you" still applies.
    expense: { type: mongoose.Schema.Types.ObjectId, required: true },
    description: { type: String, default: '' },
    date: { type: Date, required: true },
    amount: { type: Number, required: true },
    fullAmount: { type: Number, default: null },
    category: { type: String, default: 'general' },
    paidByName: { type: String, default: null },
    groupId: { type: mongoose.Schema.Types.ObjectId, default: null },
    groupName: { type: String, default: 'Deleted group' },
    groupType: { type: String, default: null },
  },
  { timestamps: true }
);

spendingShareSchema.index({ user: 1, date: -1 });
spendingShareSchema.index({ user: 1, expense: 1 }, { unique: true });

module.exports = mongoose.model('SpendingShare', spendingShareSchema);
