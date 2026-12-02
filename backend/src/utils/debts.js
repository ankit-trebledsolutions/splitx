/**
 * Who owes whom in a group, from what is still open in it.
 *
 * Two kinds of record move money between members:
 *
 *   - an expense: every UNSETTLED share of it that belongs to someone other
 *     than the payer is money that person owes the payer (a settled share has
 *     already been paid back, and the payer's own share is owed to nobody);
 *   - a payment (models/Payment.js): "X paid Y this much", recorded from the
 *     Balances card. It pays down what X owes Y, and anything beyond that
 *     becomes money Y owes X. This is how a simplified debt is settled: Ana
 *     pays Charlie even though her share was on Bob's expense.
 *
 * Simplify debts off: each pair of people is netted against each other and
 * nothing more ("You owe Sonal 1,800", "Ravi owes you 300").
 *
 * Simplify debts on: only each person's overall balance in the group matters.
 * Everyone who owes is matched with everyone who is owed, largest first, so
 * the group settles in as few payments as this finds and nobody pays money on
 * to someone else. Nobody's overall balance changes either way.
 *
 * All sums are done in whole cents so that adding many small shares can never
 * leave a stray fraction of a cent behind.
 */

const toCents = (amount) => Math.round(Number(amount) * 100);
const fromCents = (cents) => cents / 100;
const idOf = (value) => String(value?._id ?? value);

// Pair key with the smaller id first, so A→B and B→A land on the same entry.
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Every debt between two people, netted per pair: [{ from, to, amount }],
 * ids as strings, amounts in currency units, largest first.
 */
const pairwiseDebts = (expenses = [], payments = []) => {
  // For a key "a|b": positive cents = a owes b, negative = b owes a.
  const pairs = new Map();
  const owe = (debtor, creditor, cents) => {
    if (!cents || debtor === creditor) return;
    const key = pairKey(debtor, creditor);
    const signed = debtor < creditor ? cents : -cents;
    pairs.set(key, (pairs.get(key) ?? 0) + signed);
  };

  for (const expense of expenses) {
    const payer = idOf(expense.paidBy);
    for (const split of expense.splits ?? []) {
      if (split.settled) continue;
      owe(idOf(split.user), payer, toCents(split.amount));
    }
  }
  // X paid Y: the same as Y now owing X that much.
  for (const payment of payments) {
    owe(idOf(payment.to), idOf(payment.from), toCents(payment.amount));
  }

  const debts = [];
  for (const [key, cents] of pairs) {
    if (cents === 0) continue;
    const [a, b] = key.split('|');
    debts.push(cents > 0 ? { from: a, to: b, cents } : { from: b, to: a, cents: -cents });
  }
  return finish(debts);
};

/** Each person's overall balance, in cents: positive = owed money, negative = owes. */
const netCents = (debts) => {
  const net = new Map();
  for (const { from, to, amount } of debts) {
    const cents = toCents(amount);
    net.set(from, (net.get(from) ?? 0) - cents);
    net.set(to, (net.get(to) ?? 0) + cents);
  }
  return net;
};

/**
 * The fewest-payments version of some debts: who owes overall pays who is owed
 * overall, the biggest amounts matched first. Ties go by id, so the same
 * balances always give the same answer on every phone.
 */
const simplifyDebts = (debts) => {
  const net = netCents(debts);
  const byId = (a, b) => (a.id < b.id ? -1 : 1);
  const debtors = [];
  const creditors = [];
  for (const [id, cents] of net) {
    if (cents < 0) debtors.push({ id, cents: -cents });
    else if (cents > 0) creditors.push({ id, cents });
  }
  debtors.sort((a, b) => b.cents - a.cents || byId(a, b));
  creditors.sort((a, b) => b.cents - a.cents || byId(a, b));

  const simplified = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const cents = Math.min(debtors[i].cents, creditors[j].cents);
    simplified.push({ from: debtors[i].id, to: creditors[j].id, cents });
    debtors[i].cents -= cents;
    creditors[j].cents -= cents;
    if (debtors[i].cents === 0) i += 1;
    if (creditors[j].cents === 0) j += 1;
  }
  return finish(simplified);
};

/** The group's debts as its Simplify debts setting shows them. */
const groupDebts = (expenses, payments, simplify) => {
  const pairwise = pairwiseDebts(expenses, payments);
  return simplify ? simplifyDebts(pairwise) : pairwise;
};

/** What one member owes and is owed in some debts, and the difference. */
const shareOf = (debts, userId) => {
  const me = idOf(userId);
  let owe = 0;
  let owed = 0;
  for (const { from, to, amount } of debts) {
    if (from === me) owe += toCents(amount);
    else if (to === me) owed += toCents(amount);
  }
  return { youOwe: fromCents(owe), owedToYou: fromCents(owed), net: fromCents(owed - owe) };
};

/** True when nobody in the group is owed or owes anything overall. */
const everyoneSquare = (debts) => [...netCents(debts).values()].every((cents) => cents === 0);

// Cents back to currency units, biggest debt first (ties by id: stable order).
const finish = (debts) =>
  debts
    .sort((a, b) => b.cents - a.cents || (a.from + a.to < b.from + b.to ? -1 : 1))
    .map(({ from, to, cents }) => ({ from, to, amount: fromCents(cents) }));

module.exports = { pairwiseDebts, simplifyDebts, groupDebts, shareOf, everyoneSquare, toCents };
