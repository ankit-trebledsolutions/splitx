const mongoose = require('mongoose');

/**
 * Credit prices and allowances, edited by owners in the admin panel. One
 * document; whatever it does not hold comes from DEFAULTS.
 *
 * A price of 0 makes that feature free. The defaults are the launch numbers
 * (Rishabh, 9 Dec 2026): 100 free credits a month, a 50-credit welcome bonus.
 */
const DEFAULTS = {
  prices: {
    aiItinerary: 20,
    // For each started block of `callBlockMinutes`, paid by whoever started the call.
    callBlock: 5,
    // Each Tell Daizo command (after the free ones of the day, 0 by default).
    tellDaizo: 2,
    // Each bill photo read (POST /expenses/receipt/scan).
    billScan: 3,
    // Each Face Scan search in a group gallery.
    faceScan: 5,
  },
  callBlockMinutes: 10,
  signupBonus: 50,
  monthlyFree: 100,
  // The most a co-admin can grant or deduct at once. Owners have no limit.
  coAdminGrantCap: 500,
};

const walletSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'wallet', unique: true },
    prices: {
      aiItinerary: { type: Number, min: 0, default: DEFAULTS.prices.aiItinerary },
      callBlock: { type: Number, min: 0, default: DEFAULTS.prices.callBlock },
      tellDaizo: { type: Number, min: 0, default: DEFAULTS.prices.tellDaizo },
      billScan: { type: Number, min: 0, default: DEFAULTS.prices.billScan },
      faceScan: { type: Number, min: 0, default: DEFAULTS.prices.faceScan },
    },
    callBlockMinutes: { type: Number, min: 1, default: DEFAULTS.callBlockMinutes },
    signupBonus: { type: Number, min: 0, default: DEFAULTS.signupBonus },
    monthlyFree: { type: Number, min: 0, default: DEFAULTS.monthlyFree },
    coAdminGrantCap: { type: Number, min: 0, default: DEFAULTS.coAdminGrantCap },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('WalletSettings', walletSettingsSchema);
module.exports.DEFAULTS = DEFAULTS;
