const { z } = require('zod');
const { CATEGORY_KEY } = require('../utils/spendingRules');

/**
 * A group expense's fields, shared by "add an expense" (POST
 * /groups/:groupId/expenses) and "change it" (PATCH /expenses/:expenseId), so
 * an edit takes exactly the body a new expense does.
 */
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

const MAX_EXPENSE_AMOUNT = 10_000_000;
const moneyAmount = z.number().max(MAX_EXPENSE_AMOUNT, 'Amount cannot be more than 10,000,000');

// A bill photo: the link POST /expenses/receipt gave back (on any expense).
const receiptLink = z.string().trim().max(1000).regex(/^(https?:\/\/|\/)/i, 'A receipt is a link to the photo');

const groupExpenseBody = z.object({
  description: z.string().min(1, 'Description is required').max(200),
  amount: moneyAmount.positive('Amount must be greater than 0'),
  paidBy: objectId,
  splitType: z.enum(['equal', 'exact']).default('equal'),
  participants: z.array(objectId).optional(),
  splits: z.array(z.object({ user: objectId, amount: moneyAmount.nonnegative() })).optional(),
  // Any category key, so a new one needs no server release (spec 3.2).
  category: z.string().trim().toLowerCase().regex(CATEGORY_KEY, 'Pick a category').optional(),
  date: z.coerce.date().optional(),
  // Left out: kept as it is on an edit (none on a new expense). null: removed.
  receipt: receiptLink.nullable().optional(),
});

module.exports = { groupExpenseBody, moneyAmount, receiptLink, MAX_EXPENSE_AMOUNT };
