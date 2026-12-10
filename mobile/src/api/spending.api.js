import client from './client';
import { phoneTimeZone } from '../utils/spending';

/**
 * The "Just me" money calls: personal expenses, My spending, trends and
 * budgets. Months are "2026-12"; each call sends this phone's time zone so
 * the server's month and "today" match the person's.
 */
const withTz = (params = {}) => {
  const tz = phoneTimeZone();
  return tz ? { ...params, tz } : params;
};

// A personal expense: no group, only its owner sees it.
export const createPersonalExpense = async (payload) => {
  const { data } = await client.post('/expenses', payload, { params: withTz() });
  return data.data.expense;
};

export const updatePersonalExpense = async (expenseId, payload) => {
  const { data } = await client.patch(`/expenses/${expenseId}`, payload, { params: withTz() });
  return data.data.expense;
};

// { month, expenses, hasMore }
export const fetchMyExpenses = async ({ month, offset = 0, limit = 50 } = {}) => {
  const { data } = await client.get('/expenses/mine', { params: withTz({ month, offset, limit }) });
  return data.data;
};

export const fetchRepeatingExpenses = async () => {
  const { data } = await client.get('/expenses/repeating');
  return data.data.expenses;
};

/** Uploads a receipt photo ({ uri, name, type } from the image picker); returns its URL. */
export const uploadReceipt = async (file) => {
  const form = new FormData();
  form.append('photo', file);
  const { data } = await client.post('/expenses/receipt', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  });
  return data.data.url;
};

// Reads a bill photo (server: OpenAI vision). Resolves to
// { amount, title, date, category } with any of them null when not found,
// or null when this server cannot read bills yet (404) or the photo was unreadable.
export const scanReceipt = async (file) => {
  const form = new FormData();
  form.append('photo', file);
  try {
    const { data } = await client.post('/expenses/receipt/scan', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 45000,
    });
    const found = data?.data ?? null;
    if (!found) return null;
    // The total may come as a number or as text ("₹2,940.00"), under a few names.
    const raw = found.amount ?? found.total ?? found.grandTotal ?? found.totalAmount;
    const amount = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[^0-9.]/g, ''));
    return { ...found, amount: amount > 0 ? amount : null };
  } catch (err) {
    // Out of credits is the caller's to show; anything else just means no suggestion.
    if (err?.code === 'NO_CREDITS') throw err;
    return null;
  }
};

// { month, total, personal, groupShare, previousMonthTotal, byCategory: [...] }
export const fetchSpending = async (month) => {
  const { data } = await client.get('/spending', { params: withTz({ month }) });
  return data.data;
};

// { items: [...], hasMore }. kind: all | personal | group.
export const fetchSpendingItems = async ({ month, category, kind = 'all', offset = 0, limit = 50 } = {}) => {
  const params = { month, kind, offset, limit };
  if (category) params.category = category;
  const { data } = await client.get('/spending/items', { params: withTz(params) });
  return data.data;
};

// { months: [{ month, total }], average, repeatingMonthly }
export const fetchTrends = async (months = 6) => {
  const { data } = await client.get('/spending/trends', { params: withTz({ months }) });
  return data.data;
};

// Moves my share of a group expense to another category, for me only.
export const setCategoryOverride = async (expenseId, category) => {
  const { data } = await client.put('/spending/category-override', { expenseId, category });
  return data.data;
};

// { budgets: [{ category, limit }], ringAt, monthlySummary }
export const fetchBudgets = async () => {
  const { data } = await client.get('/budgets');
  return data.data;
};

export const saveBudgets = async (body) => {
  const { data } = await client.put('/budgets', body, { params: withTz() });
  return data.data;
};
