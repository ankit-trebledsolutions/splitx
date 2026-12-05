const { Router } = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const asyncHandler = require('../utils/asyncHandler');
const spendingService = require('../services/spending.service');
const budgetService = require('../services/budget.service');
const { CATEGORY_KEY, MONTH_KEY } = require('../utils/spendingRules');

/**
 * My spending (spec 3.3, 3.4) and budgets (3.6). Everything is about the
 * person asking and nobody else.
 */
const spending = Router();
const budgets = Router();
spending.use(protect);
budgets.use(protect);

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const category = z.string().trim().toLowerCase().regex(CATEGORY_KEY, 'Pick a category');
const month = z.string().regex(MONTH_KEY, 'Month is YYYY-MM').optional();
const tz = z.string().max(64).optional();

spending.get(
  '/',
  validate({ query: z.object({ month, tz }) }),
  asyncHandler(async (req, res) => {
    const data = await spendingService.monthSummary(req.user._id, req.query);
    res.json({ success: true, data });
  })
);

spending.get(
  '/items',
  validate({
    query: z.object({
      month,
      tz,
      category: category.optional(),
      kind: z.enum(['all', 'personal', 'group']).default('all'),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
  }),
  asyncHandler(async (req, res) => {
    const data = await spendingService.monthItems(req.user._id, req.query);
    res.json({ success: true, data });
  })
);

spending.get(
  '/trends',
  validate({ query: z.object({ months: z.coerce.number().int().min(1).max(24).default(6), tz }) }),
  asyncHandler(async (req, res) => {
    const data = await spendingService.trends(req.user._id, req.query);
    res.json({ success: true, data });
  })
);

// "Change the category just for you" on a group expense (screen 6).
spending.put(
  '/category-override',
  validate({ body: z.object({ expenseId: objectId, category }) }),
  asyncHandler(async (req, res) => {
    const change = await spendingService.setCategoryOverride(req.user._id, req.body.expenseId, req.body.category);
    await budgetService.checkBudgets(req.user._id, { categories: [change.myCategory], date: change.date });
    res.json({ success: true, data: { expenseId: req.body.expenseId, myCategory: change.myCategory } });
  })
);

const budgetsBody = z.object({
  budgets: z
    .array(z.object({ category, limit: z.number().positive('A budget must be more than 0').max(1e9) }))
    .max(30),
  ringAt: z.union([z.literal(50), z.literal(80), z.literal(100)]).optional(),
  monthlySummary: z.boolean().optional(),
});

budgets.get(
  '/',
  asyncHandler(async (req, res) => {
    const data = await budgetService.getBudgets(req.user._id);
    res.json({ success: true, data });
  })
);

budgets.put(
  '/',
  validate({ query: z.object({ tz }), body: budgetsBody }),
  asyncHandler(async (req, res) => {
    const data = await budgetService.putBudgets(req.user._id, req.body, req.query.tz);
    res.json({ success: true, data });
  })
);

module.exports = { spending, budgets };
