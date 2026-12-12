const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const expenseService = require('../services/expense.service');
const personalExpenseService = require('../services/personalExpense.service');
const receiptScanService = require('../services/receiptScan.service');
const { requestCurrency } = require('../utils/money');
const storage = require('../storage');

const createExpense = asyncHandler(async (req, res) => {
  const expense = await expenseService.createExpense(req.user._id, req.params.groupId, req.body);
  res.status(201).json({ success: true, data: { expense } });
});

// ?limit=&offset= reads one page (at most 100); without limit, the whole list.
const listExpenses = asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 0, 0), 100);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const data = await expenseService.listExpenses(req.params.groupId, req.user._id, { limit, offset });
  res.json({ success: true, data });
});

// POST /expenses: a "Just me" expense, in no group.
const createPersonal = asyncHandler(async (req, res) => {
  const expense = await personalExpenseService.createExpense(req.user._id, req.body, req.query.tz);
  res.status(201).json({ success: true, data: { expense } });
});

// GET /expenses/mine?month=2026-12&tz=...&offset=&limit=
const listMine = asyncHandler(async (req, res) => {
  const { month, tz, offset = 0, limit = 50 } = req.query;
  const data = await personalExpenseService.listMine(req.user._id, { month, tz, offset, limit });
  res.json({ success: true, data });
});

const uploadReceipt = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Pick a photo of the receipt');
  const stored = await storage.upload(req.file, { folder: `splix/receipts/${req.user._id}` });
  res.status(201).json({ success: true, data: { url: stored.url } });
});

// POST /expenses/receipt/scan: { amount, title, date, category, amountSource }, each null when unread.
const scanReceipt = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Pick a photo of the bill');
  const data = await receiptScanService.scan(req.user._id, req.file, { currency: requestCurrency(req) });
  res.json({ success: true, data });
});

const listRepeating = asyncHandler(async (req, res) => {
  const expenses = await personalExpenseService.listRepeating(req.user._id);
  res.json({ success: true, data: { expenses } });
});

/**
 * The routes that take an id serve both kinds. A personal expense is only
 * ever its owner's: for anyone else the id does not exist (404), whichever
 * route they try.
 */
const personalOrNull = async (req) => {
  if (!(await personalExpenseService.anyWithId(req.params.expenseId))) return null;
  return personalExpenseService.getExpense(req.params.expenseId, req.user._id);
};

const getExpense = asyncHandler(async (req, res) => {
  const personal = await personalOrNull(req);
  const expense = personal ?? (await expenseService.getExpenseForMember(req.params.expenseId, req.user._id));
  res.json({ success: true, data: { expense } });
});

// A personal expense takes the Just me fields; a group one the body that
// made it (only its creator or payer may change it).
const updateExpense = asyncHandler(async (req, res) => {
  const expense = (await personalExpenseService.anyWithId(req.params.expenseId))
    ? await personalExpenseService.updateExpense(req.params.expenseId, req.user._id, req.body, req.query.tz)
    : await expenseService.updateExpense(req.params.expenseId, req.user._id, req.body);
  res.json({ success: true, data: { expense } });
});

const settleExpense = asyncHandler(async (req, res) => {
  const expense = await expenseService.settleSplit(
    req.params.expenseId,
    req.user._id,
    req.body.userId
  );
  res.json({ success: true, data: { expense } });
});

const reopenExpense = asyncHandler(async (req, res) => {
  const expense = await expenseService.reopenExpense(req.params.expenseId, req.user._id);
  res.json({ success: true, data: { expense } });
});

const deleteExpense = asyncHandler(async (req, res) => {
  if (await personalExpenseService.anyWithId(req.params.expenseId)) {
    await personalExpenseService.deleteExpense(req.params.expenseId, req.user._id);
  } else {
    await expenseService.deleteExpense(req.params.expenseId, req.user._id);
  }
  res.json({ success: true, message: 'Expense deleted' });
});

module.exports = {
  createExpense,
  listExpenses,
  createPersonal,
  listMine,
  listRepeating,
  uploadReceipt,
  scanReceipt,
  getExpense,
  updateExpense,
  settleExpense,
  reopenExpense,
  deleteExpense,
};
