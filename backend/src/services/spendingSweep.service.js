const personalExpenseService = require('./personalExpense.service');
const budgetService = require('./budget.service');

/**
 * The timed parts of My spending:
 *
 *  - "Repeat every month" copies (spec 3.5): made on their day at 00:05
 *    where the owner is;
 *  - the monthly summary push (spec 3.6): on the 1st from 9:00 where the
 *    person is.
 *
 * Switched on with the reminder sweep (env.reminderSweep): it writes to the
 * database and sends pushes, so a developer's machine pointed at the shared
 * database must not run it.
 */
const SWEEP_EVERY_MS = 60 * 1000;
// The summaries need no minute precision, and read every Budget to decide.
const SUMMARY_EVERY_MS = 10 * 60 * 1000;

let timer = null;
let busy = false;
let lastSummary = 0;

const sweepOnce = async (now = new Date()) => {
  const made = await personalExpenseService.sweepRepeats(now);
  let summaries = 0;
  if (now.getTime() - lastSummary >= SUMMARY_EVERY_MS) {
    lastSummary = now.getTime();
    summaries = await budgetService.sweepSummaries(now);
  }
  return { made, summaries };
};

const tick = async () => {
  if (busy) return;
  busy = true;
  try {
    await sweepOnce();
  } catch (err) {
    console.error('[spending] sweep failed:', err.message);
  } finally {
    busy = false;
  }
};

const start = () => {
  if (timer) return;
  timer = setInterval(tick, SWEEP_EVERY_MS);
  timer.unref();
  tick();
};

const stop = () => {
  clearInterval(timer);
  timer = null;
};

module.exports = { start, stop, sweepOnce };
