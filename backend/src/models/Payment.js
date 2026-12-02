const mongoose = require('mongoose');

/**
 * "X paid Y this much", recorded in a group from its Balances card. It pays
 * down what X owes Y (see utils/debts.js). With Simplify debts on, X may pay
 * someone whose expense X never had a share in, which is why this is a record
 * of its own rather than a share marked settled.
 *
 * `closed` payments no longer count: once a group with payments in it is
 * square overall, its open shares are marked settled and its payments closed,
 * so the two kinds of record agree again (expense.service / payment.service).
 */
const paymentSchema = new mongoose.Schema(
  {
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true },
    from: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    to: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amount: { type: Number, required: true, min: 0.01 },
    // Always the payer or the receiver: either may record it.
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    closed: { type: Boolean, default: false },
    closedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Every balance read asks for a group's open payments.
paymentSchema.index({ group: 1, closed: 1 });

module.exports = mongoose.model('Payment', paymentSchema);
