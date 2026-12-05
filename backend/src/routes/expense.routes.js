const { Router } = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const { photoUpload } = require('../middleware/upload');
const controller = require('../controllers/expense.controller');
const { CATEGORY_KEY, PAID_WITH, MONTH_KEY } = require('../utils/spendingRules');

const router = Router();
router.use(protect);

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const expenseParams = { params: z.object({ expenseId: objectId }) };

const settleSchema = {
  params: z.object({ expenseId: objectId }),
  // Omit userId to settle your own share.
  body: z.object({ userId: objectId.optional() }),
};

// The same ceiling as group expenses (group.routes MAX_EXPENSE_AMOUNT).
const amount = z
  .number()
  .positive('Amount must be greater than 0')
  .max(10_000_000, 'Amount cannot be more than 10,000,000');
const category = z.string().trim().toLowerCase().regex(CATEGORY_KEY, 'Pick a category');
const receipt = z.string().trim().max(1000).regex(/^(https?:\/\/|\/)/i, 'A receipt is a link to the photo');
const repeat = z
  .object({
    every: z.literal('month').default('month'),
    dayOfMonth: z.number().int().min(1).max(31).optional(),
  })
  .nullable();
const tzQuery = z.object({ tz: z.string().max(64).optional() });

// A "Just me" expense (spec 3.1). Every field but amount and description optional.
const personalFields = {
  amount,
  description: z.string().trim().min(1, 'Description is required').max(200),
  category: category.optional(),
  date: z.coerce.date().optional(),
  paidWith: z.enum(PAID_WITH).nullable().optional(),
  note: z.string().trim().max(500).optional(),
  receipt: receipt.nullable().optional(),
  repeat: repeat.optional(),
};

const createPersonalSchema = { query: tzQuery, body: z.object(personalFields) };

const updatePersonalSchema = {
  params: z.object({ expenseId: objectId }),
  query: tzQuery,
  body: z.object({
    ...personalFields,
    amount: amount.optional(),
    description: personalFields.description.optional(),
  }),
};

const listMineSchema = {
  query: z.object({
    month: z.string().regex(MONTH_KEY, 'Month is YYYY-MM').optional(),
    tz: z.string().max(64).optional(),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  }),
};

router.post('/', validate(createPersonalSchema), controller.createPersonal);
// A receipt photo for a personal expense: stored like a gallery photo, and the
// link it gets back goes in the expense's `receipt`.
router.post('/receipt', photoUpload.single('photo'), controller.uploadReceipt);
// Before /:expenseId, or "mine" would be read as an id.
router.get('/mine', validate(listMineSchema), controller.listMine);
router.get('/repeating', controller.listRepeating);

router.get('/:expenseId', validate(expenseParams), controller.getExpense);
router.patch('/:expenseId', validate(updatePersonalSchema), controller.updateExpense);
router.post('/:expenseId/settle', validate(settleSchema), controller.settleExpense);
// "Paid" by mistake: the shares owe again (see expense.service reopenExpense).
router.post('/:expenseId/reopen', validate(expenseParams), controller.reopenExpense);
router.delete('/:expenseId', validate(expenseParams), controller.deleteExpense);

module.exports = router;
