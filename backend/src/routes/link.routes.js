const { Router } = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../config/env');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const linkPreview = require('../services/linkPreview.service');

const router = Router();

router.use(protect);

// A brake per person: the app asks once per link it draws (cards are kept 7
// days, so most answers come from the database), but nobody may use this
// server to fetch pages in bulk.
const previewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 150,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user._id),
  validate: { xForwardedForHeader: false },
  skip: () => env.nodeEnv === 'test',
  handler: (_req, _res, next) =>
    next(new ApiError(429, 'Too many link previews. Try again in a few minutes.', { code: 'LINK_PREVIEW_RATE_LIMITED' })),
});

const previewSchema = {
  query: z.object({ url: z.string().trim().min(1, 'A link is needed').max(2000, 'That link is too long') }),
};

// GET /links/preview?url=  ->  { preview } (null when the page gives nothing to show)
router.get(
  '/preview',
  previewLimiter,
  validate(previewSchema),
  asyncHandler(async (req, res) => {
    const preview = await linkPreview.getPreview(req.query.url);
    res.json({ success: true, data: { preview } });
  })
);

module.exports = router;
