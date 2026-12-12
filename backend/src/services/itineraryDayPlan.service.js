const ItineraryDay = require('../models/ItineraryDay');
const ItineraryUndo = require('../models/ItineraryUndo');
const Group = require('../models/Group');
const ApiError = require('../utils/ApiError');
const realtime = require('../realtime/socket');
const messageService = require('./message.service');
const walletService = require('./wallet.service');
const planner = require('./itineraryPlanner.service');
const { DAY_PLAN_KINDS } = require('./itineraryVoice.prompt');

/**
 * Tell Daizo's whole-day changes (smart planner brief, 12 Dec): add days,
 * remove days, plan days again, plan the whole trip. The understanding step
 * (itineraryVoice) says which; this works out the days, the draft the app
 * shows (section 5) and, on apply, writes the days, the removed days and the
 * trip's length together, keeping everything as it was for 24 hours of undo.
 *
 * The stored plan (in the draft, never sent to the app):
 *   { kind, write: [{ dayNumber, title, date, replaceId, activities }],
 *     removeIds, renumber: [{ id, to, date }], totalDays, baseline }
 * `baseline` is every day's id and updatedAt when the plan was made: if the
 * itinerary has changed since, the plan is out of date and is not applied.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const UNDO_MS = 24 * 60 * 60 * 1000;
const MAX_ADD = 7;
const MAX_TRIP = 14;

const idOf = (value) => String(value?._id ?? value);
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isoOf = (date) => (date ? new Date(date).toISOString().slice(0, 10) : null);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const pad = (n) => String(n).padStart(2, '0');
const hhmmOf = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

// "day 3", "days 3 and 4", "days 3, 4 and 5"
const daysText = (numbers) => {
  const list = [...numbers].sort((a, b) => a - b);
  if (list.length === 1) return `day ${list[0]}`;
  return `days ${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
};

// ---- What the member asked for -----------------------------------------------------------

/**
 * Pure: the understanding step's dayPlan, checked against the trip. Null when
 * it is not about whole days or names nothing usable. A day number after the
 * last day means adding days up to it.
 */
const readDayPlan = (raw, { days, group }) => {
  const kind = DAY_PLAN_KINDS.includes(raw?.kind) ? raw.kind : 'none';
  if (kind === 'none') return null;
  const last = days.reduce((max, day) => Math.max(max, day.dayNumber), 0);
  const existing = new Set(days.map((day) => day.dayNumber));
  const numbers = [...new Set((Array.isArray(raw.days) ? raw.days : []).filter((n) => Number.isInteger(n) && n >= 1 && n <= 365))].sort((a, b) => a - b);
  const count = Number.isInteger(raw.count) && raw.count > 0 ? raw.count : 0;
  const beyond = numbers.filter((n) => n > last);
  const plan = {
    kind,
    add: 0,
    replan: [],
    remove: [],
    tripLength: null,
    wishes: clip(raw.wishes, 600),
    style: clip(raw.style, 20) || 'general',
    named: (Array.isArray(raw.named) ? raw.named : []).map((name) => clip(name, 120)).filter(Boolean).slice(0, 8),
  };
  if (kind === 'add_days') {
    plan.add = Math.min(MAX_ADD, Math.max(1, count, beyond.length ? beyond.at(-1) - last : 0));
  } else if (kind === 'replan_days') {
    plan.replan = numbers.filter((n) => existing.has(n));
    if (beyond.length) plan.add = Math.min(MAX_ADD, beyond.at(-1) - last);
    if (!plan.replan.length && !plan.add) return null;
  } else if (kind === 'remove_days') {
    plan.remove = numbers.filter((n) => existing.has(n));
    if (!plan.remove.length) return null;
  } else if (kind === 'plan_trip') {
    plan.tripLength = Math.min(MAX_TRIP, count || Math.max(group.totalDays || 0, last, 1));
  }
  return plan;
};

// ---- The draft ------------------------------------------------------------------------------

const baselineOf = (days) => days.map((day) => [idOf(day._id), new Date(day.updatedAt ?? 0).toISOString()]);

const dateFor = (group, dayNumber) => (group.startDate ? new Date(new Date(group.startDate).getTime() + (dayNumber - 1) * DAY_MS) : null);

// The changes older app builds show (they list rows, not days).
const changesFor = ({ write, removedDays }) => {
  const out = [];
  for (const day of write) {
    for (const activity of day.before?.activities ?? []) {
      out.push({
        action: 'remove',
        dayId: idOf(day.before._id),
        dayNumber: day.dayNumber,
        activityId: idOf(activity._id),
        before: { title: activity.title, time: planner.toMinutes(activity.time) === null ? '' : hhmmOf(planner.toMinutes(activity.time)) },
        after: null,
      });
    }
    for (const activity of day.client.activities) {
      out.push({
        action: 'add',
        dayId: day.before ? idOf(day.before._id) : null,
        dayNumber: day.dayNumber,
        activityId: null,
        before: null,
        after: { title: activity.title, time: activity.time, durationMins: activity.durationMins, ...(activity.place ? { place: activity.place } : {}) },
      });
    }
  }
  for (const day of removedDays) {
    for (const activity of day.activities ?? []) {
      out.push({
        action: 'remove',
        dayId: idOf(day._id),
        dayNumber: day.dayNumber,
        activityId: idOf(activity._id),
        before: { title: activity.title, time: planner.toMinutes(activity.time) === null ? '' : hhmmOf(planner.toMinutes(activity.time)) },
        after: null,
      });
    }
  }
  return out.slice(0, 100);
};

const tripOf = (group, totalDays) => {
  const start = isoOf(group.startDate);
  return { days: totalDays, startDate: start, endDate: start ? addDays(start, totalDays - 1) : null };
};

/** Removing days: no planning, the later days move up. Pure apart from the group. */
const removeAnswer = ({ group, days, plan }) => {
  if (plan.remove.length >= days.length) {
    return { reply: 'A trip needs at least one day, so I left the itinerary as it is.', nothing: true };
  }
  const removed = new Set(plan.remove);
  const renumber = [];
  const clientDays = [];
  for (const day of days) {
    if (removed.has(day.dayNumber)) continue;
    const to = day.dayNumber - plan.remove.filter((n) => n < day.dayNumber).length;
    if (to === day.dayNumber) continue;
    const shift = day.dayNumber - to;
    const date = day.date ? new Date(new Date(day.date).getTime() - shift * DAY_MS) : dateFor(group, to);
    renumber.push({ id: idOf(day._id), to, date });
    clientDays.push({
      dayNumber: to,
      date: isoOf(date),
      title: day.title,
      status: 'changed',
      activities: (day.activities ?? []).map((activity) => {
        const start = planner.toMinutes(activity.time);
        const end = planner.toMinutes(activity.endTime);
        return {
          activityId: idOf(activity._id),
          title: activity.title,
          time: start === null ? '' : hhmmOf(start),
          durationMins: start !== null && end !== null && end > start ? end - start : 0,
          travelMins: 0,
          status: 'same',
          place: null,
        };
      }),
    });
  }
  const total = group.totalDays || days.length;
  const totalDays = Math.max(1, days.length - plan.remove.length, total - plan.remove.length);
  const removedDays = days.filter((day) => removed.has(day.dayNumber));
  const lengthText = `${totalDays} ${totalDays === 1 ? 'day' : 'days'}`;
  const first = renumber[0];
  const firstFrom = first ? days.find((d) => idOf(d._id) === first.id).dayNumber : null;
  const movesText = !first
    ? ''
    : renumber.length === 1
      ? ` Day ${firstFrom} becomes day ${first.to},`
      : ` The days after move up,`;
  const removedText = daysText(plan.remove);
  return {
    reply: `Removing ${removedText}.${movesText}${movesText ? ' and the' : ' The'} trip becomes ${lengthText}.`,
    scope: 'days',
    trip: tripOf(group, totalDays),
    days: clientDays,
    removedDays: plan.remove,
    changes: changesFor({ write: [], removedDays }),
    stored: { kind: 'remove_days', write: [], removeIds: removedDays.map((d) => idOf(d._id)), renumber, totalDays, baseline: baselineOf(days) },
  };
};

/**
 * Plans the days the member asked for and builds the draft. `onSlow` is
 * called just before the planning starts, so the request can answer 202 and
 * the app waits for the job. Resolves to { reply, question, scope, trip,
 * days, removedDays, changes, stored, usage, model, nothing }.
 */
const answer = async ({ user, group, days, plan, text, zone, history, onSlow, today }) => {
  if (plan.kind === 'remove_days') return removeAnswer({ group, days, plan });

  if (typeof onSlow === 'function') onSlow();
  const byNumber = new Map(days.map((day) => [day.dayNumber, day]));
  const last = days.reduce((max, day) => Math.max(max, day.dayNumber), 0);
  const total = group.totalDays || last;
  const start = isoOf(group.startDate);

  let numbers;
  let totalDays = total;
  let removedDays = [];
  if (plan.kind === 'plan_trip') {
    numbers = Array.from({ length: plan.tripLength }, (_, i) => i + 1);
    totalDays = plan.tripLength;
    removedDays = days.filter((day) => day.dayNumber > plan.tripLength);
  } else {
    const added = Array.from({ length: plan.add }, (_, i) => last + i + 1);
    numbers = [...plan.replan, ...added];
    totalDays = Math.max(total, last + plan.add);
  }
  const targets = numbers.map((n) => ({
    dayNumber: n,
    isoDate: start ? addDays(start, n - 1) : null,
    mode: byNumber.has(n) ? 'replace' : 'new',
  }));

  const planned = await planner.planDays({
    group,
    user,
    zone,
    city: group.location,
    tripDays: days,
    targets,
    wishes: plan.wishes,
    text,
    history,
    named: plan.named,
    style: plan.style,
    tripInfo: {
      startDate: start,
      endDate: start ? addDays(start, totalDays - 1) : null,
      days: totalDays,
      going: Array.isArray(group.members) ? group.members.length : null,
      groupName: clip(group.name, 60),
      description: clip(group.description, 300),
      today,
    },
  });
  if (planned.question) return { reply: planned.question, question: planned.question, usage: planned.usage, model: planned.model, nothing: true };

  const filled = planned.days.filter((day) => day.activities.length);
  if (!filled.length) {
    return { reply: "Sorry, I couldn't plan that. Try saying it another way.", usage: planned.usage, model: planned.model, nothing: true };
  }
  const write = filled.map((day) => {
    const before = byNumber.get(day.dayNumber) ?? null;
    const status = before ? 'replaced' : 'new';
    return {
      dayNumber: day.dayNumber,
      before,
      client: planner.toClientDay(day, { status, before, all: days }),
      saved: {
        dayNumber: day.dayNumber,
        title: clip(day.title, 120) || `Day ${day.dayNumber}`,
        date: before?.date ?? dateFor(group, day.dayNumber),
        replaceId: before ? idOf(before._id) : null,
        activities: [...day.activities].sort((a, b) => (a.start ?? 99999) - (b.start ?? 99999)).map(planner.toSaved),
      },
    };
  });
  // New days that could not be planned are left out, so the trip only grows by what was planned.
  if (plan.kind !== 'plan_trip') {
    const lastPlanned = Math.max(last, ...write.map((w) => w.dayNumber));
    totalDays = Math.max(total, lastPlanned);
  }
  const tripChanged = totalDays !== (group.totalDays || null) || plan.kind === 'plan_trip';

  const added = write.filter((w) => !w.before).map((w) => w.dayNumber);
  const replanned = write.filter((w) => w.before).map((w) => w.dayNumber);
  let reply = planned.reply;
  if (!reply) {
    if (plan.kind === 'plan_trip') reply = `Here is a new ${totalDays}-day plan.`;
    else if (added.length && !replanned.length) reply = `Here is ${daysText(added)}.`;
    else reply = `Here is ${daysText(replanned)} planned again.`;
  }
  if (!start) reply = `${reply} The trip has no start date yet, so the days have no dates.`.trim();

  return {
    reply,
    question: null,
    scope: plan.kind === 'plan_trip' ? 'trip' : 'days',
    ...(tripChanged ? { trip: tripOf(group, totalDays) } : {}),
    days: write.map((w) => w.client),
    removedDays: removedDays.map((day) => day.dayNumber),
    changes: changesFor({ write, removedDays }),
    dropped: planned.dropped,
    usage: planned.usage,
    model: planned.model,
    stored: {
      kind: plan.kind,
      write: write.map((w) => w.saved),
      removeIds: removedDays.map((day) => idOf(day._id)),
      renumber: [],
      totalDays: tripChanged ? totalDays : null,
      added,
      replanned,
      baseline: baselineOf(days),
    },
  };
};

// ---- Applying it ------------------------------------------------------------------------------

const chatLineOf = (who, stored, removedNumbers = []) => {
  if (stored.kind === 'plan_trip') return `${who} planned the whole trip again`;
  if (stored.kind === 'remove_days') return `${who} removed ${daysText(removedNumbers)} from the itinerary`;
  const parts = [];
  if (stored.replanned?.length) parts.push(`changed ${daysText(stored.replanned)}`);
  if (stored.added?.length) parts.push(`added ${daysText(stored.added)} to the itinerary`);
  return `${who} ${parts.join(' and ')}`.slice(0, 300);
};

// Every day of the group put back exactly as it was, and the trip's length and start.
const restoreAll = async (groupId, snapshot, trip) => {
  await ItineraryDay.deleteMany({ group: groupId });
  if (snapshot.length) await ItineraryDay.collection.insertMany(snapshot.map((day) => ({ ...day })));
  if (trip) await Group.updateOne({ _id: groupId }, { $set: { totalDays: trip.totalDays ?? null, startDate: trip.startDate ?? null } }, { timestamps: false });
};

/**
 * Applies a stored whole-day plan: the removed days go, later days move up,
 * planned days replace theirs or are added, and the trip's length follows,
 * with every day and the trip kept as they were for 24 hours of undo. One
 * charge per draft. If the itinerary changed since the plan was made, 409.
 */
const commit = async ({ user, group, draftId, stored, memberName }) => {
  const groupId = group._id;
  const current = await ItineraryDay.find({ group: groupId }).lean();
  const now = new Map(current.map((day) => [idOf(day._id), new Date(day.updatedAt ?? 0).toISOString()]));
  const unchanged = now.size === stored.baseline.length && stored.baseline.every(([id, at]) => now.get(id) === at);
  if (!unchanged) {
    throw new ApiError(409, 'The itinerary has changed since, so this can no longer be applied. Ask again.', { code: 'ITINERARY_OUT_OF_DATE' });
  }

  const chargeKey = `tellitin:${draftId}`;
  const charged = await walletService.charge(user._id, { feature: 'ai_itinerary', key: chargeKey, ref: draftId });
  const tripBefore = { totalDays: group.totalDays ?? null, startDate: group.startDate ?? null };
  const undoUntil = new Date(Date.now() + UNDO_MS);
  try {
    await ItineraryUndo.findOneAndUpdate(
      { group: groupId, draftId },
      { $set: { user: user._id, days: current, full: true, trip: tripBefore, expiresAt: undoUntil } },
      { upsert: true }
    );
  } catch (err) {
    if (charged) await walletService.refundQuietly(chargeKey);
    throw err;
  }

  const removedNumbers = current.filter((day) => stored.removeIds.includes(idOf(day._id))).map((day) => day.dayNumber);
  try {
    if (stored.removeIds.length) await ItineraryDay.deleteMany({ group: groupId, _id: { $in: stored.removeIds } });
    // Moving up in order, so each number is free when it is taken.
    for (const move of [...stored.renumber].sort((a, b) => a.to - b.to)) {
      // eslint-disable-next-line no-await-in-loop
      await ItineraryDay.updateOne({ _id: move.id, group: groupId }, { $set: { dayNumber: move.to, date: move.date ?? null } });
    }
    const fresh = [];
    for (const day of stored.write) {
      if (day.replaceId) {
        // eslint-disable-next-line no-await-in-loop
        const doc = await ItineraryDay.findOne({ _id: day.replaceId, group: groupId });
        if (!doc) throw new ApiError(409, 'The itinerary has changed since. Ask again.', { code: 'ITINERARY_OUT_OF_DATE' });
        doc.set({ title: day.title, activities: day.activities, date: day.date ?? doc.date });
        // eslint-disable-next-line no-await-in-loop
        await doc.save();
      } else {
        fresh.push({ group: groupId, dayNumber: day.dayNumber, title: day.title, date: day.date ?? null, activities: day.activities, createdBy: user._id });
      }
    }
    if (fresh.length) await ItineraryDay.create(fresh);
    if (stored.totalDays && stored.totalDays !== group.totalDays) {
      await Group.updateOne({ _id: groupId }, { $set: { totalDays: stored.totalDays } }, { timestamps: false });
    }
  } catch (err) {
    await restoreAll(groupId, current, tripBefore).catch((restoreErr) => console.error('[itinerary-days] restore failed:', restoreErr.message));
    if (charged) await walletService.refundQuietly(chargeKey);
    await ItineraryUndo.deleteOne({ group: groupId, draftId }).catch(() => {});
    throw err;
  }

  realtime.emitToGroup(String(groupId), 'itinerary:updated', { groupId: String(groupId) });
  if (stored.totalDays && stored.totalDays !== group.totalDays) {
    realtime.emitToGroup(String(groupId), 'group:changed', { groupId: String(groupId) });
  }
  try {
    await messageService.postSystem(groupId, chatLineOf(memberName, stored, removedNumbers));
  } catch (err) {
    console.error('[itinerary-days] chat line not posted:', err.message);
  }

  const totalDays = stored.totalDays ?? group.totalDays ?? null;
  return {
    days: await ItineraryDay.find({ group: groupId }).populate([{ path: 'createdBy', select: 'name avatar' }]).sort({ dayNumber: 1 }),
    applied: stored.write.length + stored.removeIds.length,
    creditsUsed: charged ? Math.abs(charged.amount) : 0,
    undoUntil: undoUntil.toISOString(),
    ...(totalDays ? { trip: tripOf(group, totalDays) } : {}),
  };
};

/** Undo of a whole-day change: every day and the trip's length as they were. */
const undo = async (groupId, row) => {
  await restoreAll(groupId, row.days ?? [], row.trip ?? null);
  realtime.emitToGroup(String(groupId), 'group:changed', { groupId: String(groupId) });
};

module.exports = { readDayPlan, answer, removeAnswer, commit, undo, chatLineOf, daysText };
