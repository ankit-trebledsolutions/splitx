const { Router } = require('express');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const revenuecat = require('../services/revenuecat.service');

/**
 * Calls from other services, not from the app.
 *
 *   POST /webhooks/revenuecat   a store purchase or refund (Daizo Step 10)
 */
const router = Router();

router.post(
  '/revenuecat',
  asyncHandler(async (req, res) => {
    // Not set up yet: a 503 makes RevenueCat try again later, so a purchase
    // made before the panel was filled in is not lost.
    if (!revenuecat.isConfigured()) throw new ApiError(503, 'Purchases are not set up yet', { code: 'NOT_CONFIGURED' });
    if (!revenuecat.isGenuine(req.get('authorization'))) throw ApiError.unauthorized('Not RevenueCat');
    const outcome = await revenuecat.handle(req.body);
    res.json({ success: true, data: outcome });
  })
);

module.exports = router;
