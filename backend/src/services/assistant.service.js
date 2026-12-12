const crypto = require('crypto');
const mongoose = require('mongoose');
const Group = require('../models/Group');
const Task = require('../models/Task');
const AssistantLog = require('../models/AssistantLog');
const ApiError = require('../utils/ApiError');
const integrations = require('../integrations/store');
const { CATEGORIES } = require('../utils/spendingRules');
const { textCostUsd } = require('../utils/openaiPrices');
const { money, currencyOf, userCurrency, SYMBOLS, DEFAULT_CURRENCY } = require('../utils/money');
const { DEFAULT_TZ, validTimeZone, wallClock, instantOf, dayBounds } = require('../utils/taskRules');
const groupService = require('./group.service');
const taskService = require('./task.service');
const reminderService = require('./reminder.service');
const expenseService = require('./expense.service');
const personalExpenseService = require('./personalExpense.service');
const notificationService = require('./notification.service');
const walletService = require('./wallet.service');
const speech = require('./speech.service');
const brain = require('./assistantBrain.service');
const itineraryVoice = require('./itineraryVoice.service');

/**
 * Tell Daizo (docs: "Tell Daizo voice spec - Dec 2026"). /voice and /text
 * only ever make drafts; /commit is the one place anything is saved, and it
 * saves through the same services as the app's own screens, so permissions,
 * chat cards, alarms and balances work exactly as they do there.
 */

const DRAFT_TTL_MS = 10 * 60 * 1000;
// An itinerary draft can be talked about for longer ("Which market?" ... "The one in Panaji").
const ITINERARY_DRAFT_TTL_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const COMMITTABLE = new Set(['reminder', 'task', 'list_items', 'expense', 'timer']);
const LIST_KEY = /^[a-z][a-z0-9_]{0,29}$/;
const MAX_ITEMS = 30;

// Drafts wait here for "Set it", in memory (spec 2.4: memory is fine). A
// restart loses them, which the app shows as "that took too long, try again".
const drafts = new Map();

const sweep = () => {
  const now = Date.now();
  for (const [id, entry] of drafts) if (entry.expiresAt <= now) drafts.delete(id);
};
setInterval(sweep, 60 * 1000).unref();

const unavailable = (message = 'Tell Daizo is not available right now. Please try again.') =>
  new ApiError(503, message, { code: 'ASSISTANT_UNAVAILABLE' });

const zoneOf = (tz) => (validTimeZone(tz) ? tz : DEFAULT_TZ);
const idOf = (value) => String(value?._id ?? value);
const isId = (value) => typeof value === 'string' && mongoose.isValidObjectId(value);
const clip = (value, max) => String(value ?? '').trim().slice(0, max);
const round2 = (n) => Math.round(n * 100) / 100;

// "Friday, 2026-12-11 03:40" where the person is.
const localNow = (zone, now = new Date()) => {
  const wall = new Date(wallClock(now, zone));
  const weekday = wall.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  return `${weekday}, ${wall.toISOString().slice(0, 10)} ${wall.toISOString().slice(11, 16)}`;
};

// "Sun 10:00 AM" within the week, "21 Dec, 10:00 AM" further away.
const whenText = (date, zone, now = new Date()) => {
  if (!date) return '';
  const near = date.getTime() - now.getTime() < 6 * DAY_MS;
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone });
  const day = near
    ? date.toLocaleDateString('en-US', { weekday: 'short', timeZone: zone })
    : `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: zone })},`;
  return `${day} ${time}`;
};

// "₹500", "$20": in the currency the app asked in (X-Currency).
const amountText = (amount, currency) => money(amount, currency);

const LIST_LABELS = { grocery: 'Groceries', todo: 'To-do', packing: 'Packing', work: 'Work', chore: 'Chores', bill: 'Bills' };
const listLabel = (list) => LIST_LABELS[list] ?? list.charAt(0).toUpperCase() + list.slice(1);

// The longest "in so many minutes" taken as such: a week.
const MAX_IN_MINUTES = 7 * 24 * 60;
// A named time this close behind "now" was meant as now ("at 3:48", said at
// 3:48:20), not as the same time tomorrow.
const JUST_NOW_MS = 2 * 60 * 1000;
// How far ahead "now" rings, so every phone has the alarm before it is due.
const SOON_MS = 30 * 1000;

// "In 1 minute", "after 2 hours" (`inMinutes`): exactly that long after the
// moment it was said, to the second. No calendar involved, so the date cannot
// slip. Null when no such duration was said.
const fromNow = (inMinutes, now) => {
  const minutes = Number(inMinutes);
  if (!(minutes >= 1 && minutes <= MAX_IN_MINUTES)) return null;
  return new Date(now.getTime() + Math.round(minutes) * 60 * 1000);
};

const MINUTE_MS = 60 * 1000;
const NINE_AM = 9 * 60;
// Until this hour someone still up says "tomorrow" (kal) for the morning ahead.
const NIGHT_ENDS_HOUR = 5;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
// What the model may send for a day, besides a weekday or a date. The Hindi
// words are only a fallback: the prompt asks for the English ones.
const DAY_WORDS = {
  today: 0,
  aaj: 0,
  tomorrow: 1,
  kal: 1,
  day_after: 2,
  day_after_tomorrow: 2,
  parso: 2,
};

// "09:30" as minutes after midnight. Null for anything else.
const clockOf = (text) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim());
  if (!match) return null;
  const [hours, minutes] = [Number(match[1]), Number(match[2])];
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
};

// "2026-12-25" as the local midnight of that day (wall-clock ms). Null when not a real date.
const dateOf = (text) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [y, mo, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? ms : null;
};

/**
 * The calendar day a spoken day names, as its local midnight (wall-clock ms),
 * and how far to step on when the time on it has already gone: a weekday
 * comes round again in a week, anything else the next day. No day, or one not
 * understood, is today.
 *
 * Up past midnight, before 5 AM, "tomorrow" is the morning ahead: at 3:40 AM
 * on Friday, "kal subah 9 baje" is Friday 9 AM, not Saturday, and "parso" is
 * Saturday. That is what people still awake mean (11 Dec 2026: three reminders
 * set between 3 and 4 AM all landed a day late). A weekday or a date named is
 * taken as it is.
 */
const dayNamed = (day, wallNow) => {
  const today = wallNow - (wallNow % DAY_MS);
  const word = String(day ?? '').trim().toLowerCase().replace(/\s+/g, '_');
  const offset = DAY_WORDS[word];
  if (offset !== undefined) {
    const night = offset > 0 && wallNow - today < NIGHT_ENDS_HOUR * 60 * MINUTE_MS;
    return { day: today + (night ? offset - 1 : offset) * DAY_MS, step: DAY_MS };
  }
  const weekday = WEEKDAYS.findIndex((name) => word === name || word === name.slice(0, 3));
  if (weekday >= 0) {
    const ahead = (weekday - new Date(today).getUTCDay() + 7) % 7;
    return { day: today + ahead * DAY_MS, step: 7 * DAY_MS };
  }
  return { day: dateOf(word) ?? today, step: DAY_MS };
};

/**
 * The moment a spoken day and clock time name (`said`: the model's { day,
 * time }), worked out here in the person's time zone, never the server's
 * clock or UTC. The model only reports the words; the calendar is done here,
 * because it got it wrong at night. With no time: `noTime` minutes after
 * midnight, or null when there is none.
 *
 * It moves on only when really in the past, comparing two moments: "at 9 AM"
 * said at 10 AM is tomorrow, "on Friday at 9" said on Friday at 10 is next
 * Friday, but a time in the minute just gone ("at 3:48" said at 3:48:20) rings
 * now. Before Dec 2026 anything less than 30 seconds ahead moved a day, which
 * is how a 3:49 AM reminder ended up on the next day.
 */
const timeSaid = (said, zone, now, noTime) => {
  const clock = clockOf(said?.time) ?? noTime;
  if (clock === null || clock === undefined) return null;
  const { day, step } = dayNamed(said?.day, wallClock(now, zone));
  let wall = day + clock * MINUTE_MS;
  let at = instantOf(wall, zone);
  if (at.getTime() > now.getTime()) return at;
  if (now.getTime() - at.getTime() < JUST_NOW_MS) return new Date(now.getTime() + SOON_MS);
  for (let i = 0; i < 400 && at.getTime() <= now.getTime(); i += 1) {
    wall += step;
    at = instantOf(wall, zone);
  }
  return at;
};

/**
 * A reminder time (spec 2.3): "in 1 minute", "after 2 hours" from the moment
 * it was said (fromNow), otherwise the day and time said (timeSaid), at 9 AM
 * when no time was said.
 */
const reminderTime = (said, zone, now = new Date(), inMinutes = 0) =>
  fromNow(inMinutes, now) ?? timeSaid(said, zone, now, NINE_AM);

// A task's due time: the same, but none when no time was said.
const taskDue = (said, zone, now = new Date(), inMinutes = 0) =>
  fromNow(inMinutes, now) ?? timeSaid(said, zone, now, null);

const spokenTime = (raw) => ({ day: raw.day, time: raw.time });

// ---- Context for OpenAI ---------------------------------------------------------

const membersOf = (group) => (group.members ?? []).map((m) => ({ id: idOf(m), name: m.name ?? '' }));
const listsOf = (group) => (group.lists?.length ? [...group.lists] : ['todo']);
const groupCard = (group) => ({
  id: idOf(group),
  name: group.name,
  type: group.groupType ?? 'trip',
  lists: listsOf(group),
  members: membersOf(group),
});

const loadScope = async (user, groupId) => {
  if (groupId) {
    const group = await groupService.getGroupForMember(groupId, user._id);
    return { group, groups: new Map([[idOf(group), group]]) };
  }
  const mine = await Group.find({ members: user._id })
    .select('name groupType lists members')
    .populate('members', 'name')
    .sort({ updatedAt: -1 })
    .limit(20);
  return { group: null, groups: new Map(mine.map((group) => [idOf(group), group])) };
};

const openTasksOf = async (user, group) =>
  Task.find(group ? { group: group._id, status: 'open' } : { owner: user._id, group: null, status: 'open' })
    .select('title')
    .sort({ updatedAt: -1 })
    .limit(30)
    .lean();

const contextFor = ({ user, scope, zone, openTasks, currency }) => ({
  now: localNow(zone),
  timeZone: zone,
  // What the person's amounts are in: said back with this symbol.
  currency: { code: currencyOf(currency) ?? DEFAULT_CURRENCY, symbol: SYMBOLS[currencyOf(currency) ?? DEFAULT_CURRENCY] },
  me: { id: idOf(user), name: user.name },
  group: scope.group ? groupCard(scope.group) : null,
  // Only with no group: where a named group or person could be (spec rule 4).
  myGroups: scope.group ? undefined : [...scope.groups.values()].map(groupCard),
  openTasks: openTasks.map((task) => ({ id: idOf(task), title: task.title })),
});

// ---- Checking what OpenAI said ----------------------------------------------------

/**
 * One draft as the app sees it, built only from what the database allows:
 * people from that group, a group the person is in, a list the group has, a
 * task that is open. Null for a draft that cannot be confirmed as it is.
 */
const shapeDraft = (raw, { user, scope, zone, openTasks, now = new Date(), currency: ctxCurrency = DEFAULT_CURRENCY }) => {
  const kind = brain.KINDS.includes(raw?.kind) ? raw.kind : 'unknown';
  if (!COMMITTABLE.has(kind)) return null;

  const groupId = scope.group ? idOf(scope.group) : scope.groups.has(raw.groupId) ? raw.groupId : null;
  const group = groupId ? scope.groups.get(groupId) : null;
  const members = group ? membersOf(group) : [];
  const memberById = new Map(members.map((m) => [m.id, m]));
  const me = idOf(user);

  const forIds = group ? [...new Set((raw.forIds ?? []).filter((id) => memberById.has(id)))] : [];
  const forPeople = forIds.map((id) => ({ _id: id, name: memberById.get(id).name }));
  const title = clip(raw.title, 200);
  const repeat = ['daily', 'weekly', 'monthly'].includes(raw.repeat) ? raw.repeat : null;

  const draft = {
    kind,
    summary: '',
    groupId,
    title,
    remindAt: null,
    alarm: kind === 'reminder',
    repeat: null,
    for: forPeople,
    list: null,
    items: [],
    amount: null,
    paidBy: null,
    split: null,
    category: null,
    description: null,
    minutes: null,
    taskId: null,
  };

  const forText = () => {
    const others = forPeople.filter((p) => p._id !== me);
    return others.length ? ` · for ${others.map((p) => p.name.split(' ')[0]).join(', ')}` : '';
  };

  if (kind === 'reminder') {
    if (!title) return null;
    draft.remindAt = reminderTime(spokenTime(raw), zone, now, raw.inMinutes);
    draft.repeat = repeat;
    draft.summary = `${title}${forText()} · ${whenText(draft.remindAt, zone)}${repeat ? ` · every ${repeat.replace('ly', '').replace('dai', 'day')}` : ''}`;
    return draft;
  }

  if (kind === 'task') {
    if (!title) return null;
    const due = taskDue(spokenTime(raw), zone, now, raw.inMinutes);
    draft.remindAt = due;
    draft.summary = `${title}${forText()}${due ? ` · ${whenText(due, zone)}` : ''}`;
    return draft;
  }

  if (kind === 'list_items') {
    const items = (raw.items ?? [])
      .map((item) => ({
        title: clip(item?.title, 200),
        quantity: clip(item?.quantity, 60) || null,
        section: clip(item?.section, 40).toLowerCase() || null,
      }))
      .filter((item) => item.title)
      .slice(0, MAX_ITEMS);
    if (!items.length) return null;
    const lists = group ? listsOf(group) : null;
    let list = LIST_KEY.test(raw.list) ? raw.list : null;
    if (lists && !lists.includes(list)) list = lists.includes('grocery') ? 'grocery' : 'todo';
    draft.list = list ?? 'todo';
    draft.items = items;
    draft.title = '';
    draft.summary = `${items.map((item) => item.title).join(', ')} · ${listLabel(draft.list)}`;
    return draft;
  }

  if (kind === 'expense') {
    const amount = Number(raw.amount);
    if (!(amount > 0 && amount < 1e8)) return null;
    draft.amount = round2(amount);
    draft.category = CATEGORIES.includes(raw.category) ? raw.category : 'general';
    draft.description = clip(raw.description, 200) || title || 'Expense';
    draft.title = '';
    if (group) {
      const payer = memberById.get(raw.paidById) ?? memberById.get(me);
      const participants = [...new Set((raw.participantIds ?? []).filter((id) => memberById.has(id)))];
      draft.paidBy = { _id: payer.id, name: payer.name };
      draft.split = { type: 'equal', participants: participants.length ? participants : members.map((m) => m.id) };
      draft.summary = `${amountText(draft.amount, ctxCurrency)} · ${draft.description} · paid by ${payer.id === me ? 'you' : payer.name.split(' ')[0]} · split equally (${draft.split.participants.length})`;
    } else {
      draft.summary = `${amountText(draft.amount, ctxCurrency)} · ${draft.description}`;
    }
    return draft;
  }

  // timer
  const minutes = Math.round(Number(raw.minutes));
  if (!(minutes >= 1 && minutes <= 600)) return null;
  const task = openTasks.find((t) => idOf(t) === raw.taskId);
  draft.minutes = minutes;
  draft.taskId = task ? idOf(task) : null;
  draft.title = task ? task.title : title || 'Focus';
  draft.summary = `${minutes} min timer · ${draft.title}`;
  return draft;
};

// "3 things today: Pay credit card at 10 AM, Milk, Send the deck at 4:30 PM."
const todaySpoken = async (user, zone, language) => {
  const { tasks } = await taskService.myDay(user._id, zone);
  const open = tasks.filter((task) => task.status === 'open');
  const hindi = language === 'hi' || language === 'hi-en';
  if (!open.length) return hindi ? 'Aaj kuch nahi hai.' : 'Nothing on today.';
  const shown = open.slice(0, 5).map((task) => {
    if (!task.dueAt) return task.title;
    const time = new Date(task.dueAt).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: zone,
    });
    return `${task.title} at ${time.replace(':00 ', ' ')}`;
  });
  const more = open.length > 5 ? `, and ${open.length - 5} more` : '';
  const things = open.length === 1 ? (hindi ? '1 kaam' : '1 thing') : hindi ? `${open.length} kaam` : `${open.length} things`;
  return `${hindi ? `Aaj ${things}` : `${things} today`}: ${shown.join(', ')}${more}.`;
};

// ---- Limits ------------------------------------------------------------------------

/**
 * Each command costs the Wallet price "Tell Daizo" in credits (feature
 * tell_daizo), after the free ones of the day where the person is (OpenAI card,
 * 0 by default). Charged here, before anything is sent to OpenAI; with too few
 * credits: 402 NO_CREDITS { needed, balance, feature }, the same as calls and AI
 * plans. A command that ends up doing nothing is given back (giveBack).
 * Resolves to the log row this command is counted on.
 */
const admit = async ({ user, zone, input, via, groupId, unpaid = false }) => {
  const free = Number(integrations.openai().assistantFreePerDay ?? 0);
  const log = new AssistantLog({ user: user._id, group: groupId ?? null, input, via });
  // An itinerary change asked for from the itinerary: asking is free, the
  // apply is charged like an AI replan (brief, 11 Dec).
  if (unpaid) {
    await log.save();
    return log;
  }

  let used = 0;
  if (free > 0) {
    const { start } = dayBounds(zone);
    // Itinerary requests are free and do not use up the free commands.
    used = await AssistantLog.countDocuments({ user: user._id, createdAt: { $gte: start }, kinds: { $ne: 'itinerary' } });
  }
  if (used >= free) {
    // Null when the price is 0: free for now.
    const charged = await walletService.charge(user._id, { feature: 'tell_daizo', key: `tell:${log._id}`, ref: log._id });
    log.charged = Boolean(charged);
  }
  await log.save();
  return log;
};

// Only commands that did something are paid for (Rishabh, 9 Dec).
const giveBack = async (log) => {
  if (!log.charged) return;
  try {
    await walletService.refund(`tell:${log._id}`);
    log.charged = false;
  } catch (err) {
    console.error(`[assistant] refund of tell:${log._id} failed:`, err.message);
  }
};

// ---- /voice and /text ---------------------------------------------------------------

// Log rows still being saved after their answer has gone, so tests can wait
// for them (_settled).
const saving = new Set();
const settle = (promise) => {
  saving.add(promise);
  promise.finally(() => saving.delete(promise));
};
const _settled = () => Promise.all([...saving]);

/**
 * Understands one command. `audio` ({ buffer, mimetype, originalname }) for
 * /voice, `text` for /text. Saves nothing but the log row.
 */
/**
 * The earlier itinerary draft a follow-up answers ("Which market?" ... "The
 * one in Panaji"), when it is still there and is this person's, in this group.
 */
const itineraryEntryFor = (followUpId, user, group) => {
  if (!followUpId || !group) return null;
  const entry = drafts.get(followUpId);
  if (!entry || entry.kind !== 'itinerary' || entry.expiresAt <= Date.now()) return null;
  if (entry.userId !== idOf(user) || entry.groupId !== idOf(group)) return null;
  return entry;
};

// One itinerary request, answered as one draft of kind "itinerary".
const itineraryAnswer = async ({ user, scope, transcript, language, zone, via, log, followUp, followUpId, onSlow }) => {
  const result = await itineraryVoice.ask({ user, group: scope.group, text: transcript, zone, followUp, onSlow });
  Object.assign(log, {
    // What the itinerary steps cost (understanding, research, planning), on
    // top of the general step's when that ran first. Web search fees are not in it.
    ...(result.usage ? { brainUsd: Math.round(((log.brainUsd ?? 0) + textCostUsd(result.model, result.usage)) * 1e6) / 1e6 } : {}),
    inputTokens: result.usage?.inputTokens ?? log.inputTokens,
    outputTokens: result.usage?.outputTokens ?? log.outputTokens,
    reasoningTokens: result.usage?.reasoningTokens ?? log.reasoningTokens,
    model: result.model ?? log.model,
  });
  if (followUp) drafts.delete(followUpId);
  const draftId = `d_${crypto.randomBytes(9).toString('base64url')}`;
  drafts.set(draftId, {
    userId: idOf(user),
    kind: 'itinerary',
    groupId: idOf(scope.group),
    zone,
    via,
    logId: log._id,
    expiresAt: Date.now() + ITINERARY_DRAFT_TTL_MS,
    plan: result.plan,
    history: result.history,
  });
  log.ok = true;
  log.kinds = ['itinerary'];
  return {
    transcript,
    language,
    drafts: [
      {
        draftId,
        kind: 'itinerary',
        reply: result.reply,
        changes: result.changes,
        suggestions: result.suggestions,
        // Whole days (smart planner, 12 Dec): the days after the change.
        ...(result.days ? { scope: result.scope, ...(result.trip ? { trip: result.trip } : {}), days: result.days, removedDays: result.removedDays ?? [] } : {}),
      },
    ],
    question: result.question,
    spoken: result.reply,
  };
};

const ask = async ({ user, text, audio, groupId, tz, source, focus, followUpId, onSlow = null, currency = null }) => {
  const started = Date.now();
  const zone = zoneOf(tz);
  const via = source === 'watch' ? 'watch' : 'phone';
  const input = audio ? 'voice' : 'text';

  const scope = await loadScope(user, groupId);
  if (!brain.isConfigured() || (audio && !speech.isConfigured())) {
    throw unavailable('Tell Daizo is not set up yet.');
  }

  // A trip's itinerary: asked from the itinerary, or answering an earlier
  // itinerary draft. Checked (daily cap, credits for the apply) before
  // anything is paid for.
  const trip = scope.group?.groupType === 'trip' ? scope.group : null;
  const followUp = trip ? itineraryEntryFor(followUpId, user, trip) : null;
  const itineraryFirst = Boolean(trip) && (focus === 'itinerary' || Boolean(followUp));
  if (itineraryFirst) await itineraryVoice.assertMayAsk(user._id);

  // Read while the credit is taken and the recording is heard, not after.
  const openTasksLoading = openTasksOf(user, scope.group);
  openTasksLoading.catch(() => {}); // awaited below; dropped by a command that stops early

  const log = await admit({ user, zone, input, via, groupId: scope.group?._id, unpaid: itineraryFirst });
  try {
    let transcript = clip(text, 1000);
    let heardLanguage = null;
    if (audio) {
      const speechStarted = Date.now();
      try {
        const heard = await speech.transcribe({
          buffer: audio.buffer,
          mimetype: audio.mimetype,
          filename: audio.originalname,
          // The names people may say, spelled as the group has them (spec).
          names: scope.group ? membersOf(scope.group).map((m) => m.name) : [user.name],
        });
        log.speechMs = Date.now() - speechStarted;
        transcript = heard.transcript;
        heardLanguage = heard.language;
        log.audioSeconds = heard.seconds;
        log.speechUsd = heard.costUsd;
      } catch (err) {
        log.speechMs = Date.now() - speechStarted;
        if (!(err instanceof speech.SpeechError)) throw err;
        if (err.kind === 'EMPTY') {
          log.ok = true;
          log.kinds = ['unknown'];
          await giveBack(log);
          return { transcript: '', language: null, drafts: [], question: null, spoken: "I didn't catch that. Please try again." };
        }
        log.error = err.kind;
        await giveBack(log);
        if (err.kind === 'TOO_LONG') throw new ApiError(413, err.message, { code: 'AUDIO_TOO_LONG' });
        if (err.kind === 'BAD_AUDIO') throw new ApiError(400, err.message, { code: 'BAD_AUDIO' });
        throw unavailable();
      }
    }

    // Clearly about the itinerary: straight to the trip planner.
    if (itineraryFirst || (trip && itineraryVoice.looksLikeItinerary(transcript))) {
      if (!itineraryFirst) {
        await giveBack(log);
        await itineraryVoice.assertMayAsk(user._id);
      }
      return await itineraryAnswer({ user, scope, transcript, language: heardLanguage || 'en', zone, via, log, followUp, followUpId, onSlow });
    }

    const openTasks = await openTasksLoading;
    // "In 1 minute" counts from when they asked, not from when the model answered.
    const ctx = { user, scope, zone, openTasks, now: new Date(started), currency: currencyOf(currency) ?? userCurrency(user) };
    let thought;
    const brainStarted = Date.now();
    try {
      thought = await brain.understand(transcript, contextFor(ctx));
    } catch (err) {
      log.brainMs = Date.now() - brainStarted;
      if (!(err instanceof brain.BrainError)) throw err;
      log.error = err.kind;
      await giveBack(log);
      throw unavailable();
    }
    Object.assign(log, {
      brainMs: Date.now() - brainStarted,
      brainUsd: thought.costUsd,
      inputTokens: thought.inputTokens,
      outputTokens: thought.outputTokens,
      reasoningTokens: thought.reasoningTokens,
      model: thought.model,
      effort: thought.effort,
    });

    const { answer } = thought;
    const language = clip(answer.language, 10) || heardLanguage || 'en';
    const kinds = (answer.drafts ?? []).map((d) => (brain.KINDS.includes(d?.kind) ? d.kind : 'unknown'));

    // A trip request the general step recognised as an itinerary change.
    if (trip && kinds.includes('itinerary')) {
      await giveBack(log);
      await itineraryVoice.assertMayAsk(user._id);
      return await itineraryAnswer({ user, scope, transcript, language, zone, via, log, followUp: null, followUpId: null, onSlow });
    }
    const shaped = (answer.drafts ?? []).map((raw) => shapeDraft(raw, ctx)).filter(Boolean);

    const expiresAt = Date.now() + DRAFT_TTL_MS;
    const out = shaped.map((draft) => {
      const draftId = `d_${crypto.randomBytes(9).toString('base64url')}`;
      drafts.set(draftId, { userId: idOf(user), draft, zone, via, logId: log._id, expiresAt });
      return { draftId, ...draft, remindAt: draft.remindAt ? draft.remindAt.toISOString() : null };
    });

    // Nothing to set and nothing read out: not paid for.
    if (!out.length && !kinds.includes('today')) await giveBack(log);

    let spoken = clip(answer.spoken, 300);
    if (kinds.includes('today')) spoken = await todaySpoken(user, zone, language);
    if (!spoken) spoken = out.length ? 'Okay. Tap Set it to save.' : 'Try: remind Aman to pay rent on Sunday.';

    log.ok = true;
    log.kinds = kinds.length ? kinds : ['unknown'];
    return {
      transcript,
      language,
      drafts: out,
      question: clip(answer.question, 300) || null,
      spoken,
    };
  } finally {
    log.ms = Date.now() - started;
    // Saved after the answer has gone: the app does not wait for the log.
    settle(log.save().catch((err) => console.error('[assistant] log not saved:', err.message)));
    console.log(
      `[assistant] ${log.input} ${log.ok ? 'ok' : `failed (${log.error ?? 'error'})`} ${log.ms} ms` +
        ` (speech ${log.speechMs ?? '-'} ms, understanding ${log.brainMs ?? '-'} ms, thinking ${log.effort ?? '-'})` +
        ` kinds=${log.kinds.join(',') || '-'} audio=${log.audioSeconds ?? '-'}s speech=$${log.speechUsd ?? 0}` +
        ` understanding=$${log.brainUsd ?? 0} tokens=${log.inputTokens ?? 0}/${log.outputTokens ?? 0}` +
        ` (thinking ${log.reasoningTokens ?? 0})`
    );
  }
};

// ---- /commit ---------------------------------------------------------------------------

// What the app may change on a draft before "Set it" (spec 2.4). Everything is
// checked again by the services that save it.
const applyEdits = (draft, edits = {}, zone) => {
  const next = { ...draft };
  if (edits.title !== undefined && draft.kind !== 'list_items' && draft.kind !== 'expense') next.title = clip(edits.title, 200);
  if (edits.remindAt !== undefined) next.remindAt = edits.remindAt ? new Date(edits.remindAt) : null;
  if (edits.repeat !== undefined) next.repeat = edits.repeat;
  if (edits.for !== undefined) next.for = edits.for.map((id) => ({ _id: String(id) }));
  if (edits.list !== undefined) next.list = edits.list;
  if (edits.items !== undefined) {
    next.items = edits.items
      .map((item) => ({ title: clip(item.title, 200), quantity: clip(item.quantity, 60) || null, section: clip(item.section, 40).toLowerCase() || null }))
      .filter((item) => item.title)
      .slice(0, MAX_ITEMS);
  }
  if (edits.amount !== undefined) next.amount = round2(edits.amount);
  if (edits.paidBy !== undefined) next.paidBy = { _id: String(edits.paidBy) };
  if (edits.participants !== undefined) next.split = { type: 'equal', participants: edits.participants.map(String) };
  if (edits.category !== undefined) next.category = CATEGORIES.includes(edits.category) ? edits.category : 'general';
  if (edits.description !== undefined) next.description = clip(edits.description, 200);
  if (edits.minutes !== undefined) next.minutes = edits.minutes;
  if (!next.title && (next.kind === 'reminder' || next.kind === 'task')) throw ApiError.badRequest('Give it a title');
  if (next.kind === 'list_items' && !next.items.length) throw ApiError.badRequest('Add at least one item');
  if (next.kind === 'reminder' && !next.remindAt) next.remindAt = reminderTime({}, zone);
  return next;
};

// "Rishi set a reminder for you: Pay rent, Sun 10:00 AM" to the people it is
// for, but not to the person who said it (spec 2.4).
const tellThem = async ({ user, others, groupId, kind, title, at, zone, entityId }) => {
  const what = kind === 'reminder' ? 'a reminder' : 'a task';
  await Promise.all(
    others.map((userId) =>
      notificationService.notifyUser({
        userId,
        type: kind === 'reminder' ? 'reminder' : 'task',
        title: `${user.name} set ${what} for you`,
        body: `${title}${at ? `, ${whenText(at, zone)}` : ''}`,
        groupId,
        entityId,
      })
    )
  );
};

const commit = async ({ user, draftId, edits, source }) => {
  const entry = drafts.get(draftId);
  if (!entry || entry.expiresAt <= Date.now() || entry.userId !== idOf(user)) {
    throw new ApiError(410, 'That took too long. Please say it again.', { code: 'DRAFT_EXPIRED' });
  }

  if (entry.kind === 'itinerary') {
    // Taken out first, so a double tap cannot apply it twice.
    drafts.delete(draftId);
    let created;
    try {
      created = await itineraryVoice.commit({ user, groupId: entry.groupId, draftId, plan: entry.plan, edits });
    } catch (err) {
      // Nothing was written: it can be tried again (by an admin, or after topping up).
      drafts.set(draftId, entry);
      throw err;
    }
    await AssistantLog.updateOne({ _id: entry.logId }, { $inc: { committed: 1 } }).catch(() => {});
    return { created };
  }
  const zone = entry.zone;
  const via = source === 'watch' || source === 'phone' ? source : entry.via;
  const draft = applyEdits(entry.draft, edits, zone);
  // "In 1 minute" with Set it tapped two minutes later: ring now rather than
  // refuse a time in the past. A time they picked themselves is checked as usual.
  if (draft.kind === 'reminder' && edits?.remindAt === undefined && draft.remindAt.getTime() <= Date.now()) {
    draft.remindAt = new Date(Date.now() + SOON_MS);
  }
  const me = idOf(user);
  const { groupId } = draft;
  // A group they have left since is refused here, like on any screen.
  if (groupId) await groupService.getGroupForMember(groupId, user._id);

  // Taken out first, so a double tap cannot save it twice.
  drafts.delete(draftId);
  const created = {};
  try {
    const forIds = [...new Set(draft.for.map((p) => p._id))];
    const others = forIds.filter((id) => id !== me);

    if (draft.kind === 'reminder') {
      if (groupId) {
        const assignees = forIds.length ? forIds : [me];
        created.task = await taskService.createTask(user._id, groupId, {
          title: draft.title,
          dueAt: draft.remindAt,
          assignees,
          via,
          // The reminder's card says it all; the task needs no card of its own.
          quiet: true,
        });
        created.reminder = await reminderService.createReminder(
          user._id,
          groupId,
          {
            title: draft.title,
            remindAt: draft.remindAt,
            task: created.task._id,
            audience: others.length ? 'assignees' : 'me',
            repeat: draft.repeat,
            via,
            notifySeparately: others,
          },
          { tz: zone }
        );
        await tellThem({ user, others, groupId, kind: 'reminder', title: draft.title, at: draft.remindAt, zone, entityId: created.task._id });
      } else {
        created.task = await taskService.createPersonalTask(user._id, { title: draft.title, dueAt: draft.remindAt, via });
        created.reminder = await reminderService.createReminder(
          user._id,
          null,
          { title: draft.title, remindAt: draft.remindAt, task: created.task._id, repeat: draft.repeat, via },
          { tz: zone }
        );
      }
    } else if (draft.kind === 'task') {
      if (groupId) {
        created.task = await taskService.createTask(user._id, groupId, {
          title: draft.title,
          dueAt: draft.remindAt,
          assignees: forIds,
          via,
          notifySeparately: others,
        });
        await tellThem({ user, others, groupId, kind: 'task', title: draft.title, at: draft.remindAt, zone, entityId: created.task._id });
      } else {
        created.task = await taskService.createPersonalTask(user._id, { title: draft.title, dueAt: draft.remindAt, via });
      }
    } else if (draft.kind === 'list_items') {
      created.tasks = [];
      for (const item of draft.items) {
        const payload = {
          title: item.title,
          quantity: item.quantity ?? undefined,
          section: item.section ?? undefined,
          list: draft.list,
          via,
        };
        created.tasks.push(
          groupId
            ? await taskService.createTask(user._id, groupId, payload)
            : await taskService.createPersonalTask(user._id, payload)
        );
      }
      [created.task] = created.tasks;
    } else if (draft.kind === 'expense') {
      if (!(draft.amount > 0)) throw ApiError.badRequest('The amount must be more than 0');
      if (groupId) {
        created.expense = await expenseService.createExpense(user._id, groupId, {
          description: draft.description,
          amount: draft.amount,
          paidBy: draft.paidBy?._id ?? me,
          splitType: 'equal',
          participants: draft.split?.participants ?? [],
          category: draft.category ?? 'general',
          date: new Date(),
          via,
        });
      } else {
        created.expense = await personalExpenseService.createExpense(
          user._id,
          { amount: draft.amount, description: draft.description, category: draft.category ?? 'general', via },
          zone
        );
      }
    } else if (draft.kind === 'timer') {
      // The phone runs the timer; the server only makes the task if it is new.
      if (draft.taskId) {
        created.task = await taskService.getTaskForMember(draft.taskId, user._id);
      } else {
        created.task = groupId
          ? await taskService.createTask(user._id, groupId, { title: draft.title, via })
          : await taskService.createPersonalTask(user._id, { title: draft.title, via });
      }
    }
  } catch (err) {
    // Nothing was saved (or the error was ours): let them fix it and try again.
    if (!Object.keys(created).length) drafts.set(draftId, entry);
    throw err;
  }

  await AssistantLog.updateOne({ _id: entry.logId }, { $inc: { committed: 1 } }).catch(() => {});
  return { created };
};

// ---- Long requests: answered as a job -------------------------------------------------

// A request that will take longer than this is answered 202 { jobId }, and the
// app asks GET /assistant/jobs/:jobId every 2 seconds (brief, section 8).
const JOB_AFTER_MS = 7000;
const JOB_TTL_MS = 30 * 60 * 1000;
const jobs = new Map();

const sweepJobs = () => {
  const now = Date.now();
  for (const [id, job] of jobs) if (job.expiresAt <= now) jobs.delete(id);
};

const startJob = (user, work) => {
  sweepJobs();
  const jobId = `j_${crypto.randomBytes(9).toString('base64url')}`;
  const job = { userId: idOf(user), status: 'working', result: null, message: null, expiresAt: Date.now() + JOB_TTL_MS };
  jobs.set(jobId, job);
  job.done = work.then(
    (data) => {
      job.status = 'done';
      job.result = data;
    },
    (err) => {
      job.status = 'failed';
      job.message = err instanceof ApiError || err?.statusCode ? err.message : 'Daizo could not make that plan. Try again.';
      job.code = err?.code ?? null;
      if (!(err instanceof ApiError)) console.error('[assistant] job failed:', err?.message);
    }
  );
  return jobId;
};

/**
 * POST /text and /voice: the answer, or { jobId } when it will take longer
 * than a request should wait (a whole trip being planned says so as soon as
 * the planning starts; anything else after 7 seconds).
 */
const askOrJob = async ({ jobs = true, ...args }) => {
  // A build that cannot wait for a job gets the answer the old way.
  if (!jobs) return { data: await ask(args) };
  let markSlow = () => {};
  const slow = new Promise((resolve) => {
    markSlow = resolve;
  });
  const work = ask({ ...args, onSlow: () => markSlow() });
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, JOB_AFTER_MS);
  });
  const first = await Promise.race([
    work.then(
      (data) => ({ data }),
      (err) => ({ err })
    ),
    slow.then(() => ({ slow: true })),
    late.then(() => ({ slow: true })),
  ]);
  clearTimeout(timer);
  if (first.err) throw first.err;
  if (first.data) return { data: first.data };
  return { jobId: startJob(args.user, work), work };
};

/** GET /assistant/jobs/:jobId: { status, result, message }, for the person who asked only. */
const jobStatus = (user, jobId) => {
  const job = jobs.get(jobId);
  if (!job || job.expiresAt <= Date.now() || job.userId !== idOf(user)) {
    throw new ApiError(404, 'That request is no longer there. Please ask again.', { code: 'JOB_NOT_FOUND' });
  }
  return {
    status: job.status,
    result: job.status === 'done' ? job.result : null,
    message: job.status === 'failed' ? job.message : null,
    ...(job.status === 'failed' && job.code ? { code: job.code } : {}),
  };
};

// ---- /transcribe -----------------------------------------------------------------

/**
 * POST /assistant/transcribe (brief, 12 Dec): a voice note of up to 2 minutes
 * for the "Anything else?" box on Plan with AI, as English text. The same
 * speech step as /voice, and nothing else: no drafts, no AI action, no log
 * row, no credits. Hindi and Hinglish come back in English. Nothing heard:
 * an empty text. Resolves to { text }.
 */
const transcribeNote = async ({ user, audio }) => {
  if (!speech.isConfigured()) throw unavailable('Speech to text is not set up yet.');
  let heard;
  try {
    heard = await speech.transcribe({
      buffer: audio.buffer,
      mimetype: audio.mimetype,
      filename: audio.originalname,
      names: [user.name],
      maxSeconds: speech.NOTE_MAX_SECONDS,
    });
  } catch (err) {
    if (!(err instanceof speech.SpeechError)) throw err;
    if (err.kind === 'EMPTY') return { text: '' };
    if (err.kind === 'TOO_LONG') throw new ApiError(413, err.message, { code: 'AUDIO_TOO_LONG' });
    if (err.kind === 'BAD_AUDIO') throw new ApiError(400, err.message, { code: 'BAD_AUDIO' });
    throw unavailable('Speech to text is not available right now. Please type instead.');
  }
  const { text } = await speech.toEnglish(heard.transcript, { language: heard.language, userId: user._id });
  return { text: text.slice(0, 2000) };
};

// Tests only.
const _drafts = drafts;
const _jobs = jobs;

module.exports = {
  ask,
  askOrJob,
  jobStatus,
  commit,
  transcribeNote,
  shapeDraft,
  reminderTime,
  taskDue,
  localNow,
  whenText,
  todaySpoken,
  _drafts,
  _jobs,
  _settled,
};
