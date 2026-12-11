const env = require('../config/env');
const integrations = require('../integrations/store');
const ItineraryChat = require('../models/ItineraryChat');
const ItineraryDay = require('../models/ItineraryDay');
const ItineraryJob = require('../models/ItineraryJob');
const Stay = require('../models/Stay');
const Attraction = require('../models/Attraction');
const ApiError = require('../utils/ApiError');
const { TIME_12H, timeToMinutes, sortByTime } = require('../utils/itineraryTime');
// Called as realtime.emitToGroup(...), never destructured, so tests can swap the function.
const realtime = require('../realtime/socket');
const ai = require('./ai.service');
const groupService = require('./group.service');
const messageService = require('./message.service');
const walletService = require('./wallet.service');
const aiItineraryService = require('./aiItinerary.service');
const { clean } = require('./aiItinerary.sanitizer');
const { ICONS } = require('./aiItinerary.prompt');
const { ACTIONS, MAX_CHANGES, buildChatFacts, buildChatRequest } = require('./aiItineraryChat.prompt');

/**
 * Talking to the AI planner (Rishi's brief, 12 Dec, item 8):
 *
 *   POST /groups/:id/itinerary/ai/chat        one message in, a reply and the
 *                                             changes it suggests out. Nothing
 *                                             is saved to the itinerary.
 *   POST /groups/:id/itinerary/ai/chat/apply  writes the changes the member
 *                                             picked, and only then charges.
 *
 * One OpenAI call per message, answered while the member waits (a few seconds,
 * at most 30), so there is never a job to follow. The price is that of one AI
 * plan, charged once per applied set of changes. Messages themselves are free,
 * which is why they have daily caps of their own, and why someone who could
 * not pay for an Apply is not sent to OpenAI at all.
 *
 * Changes are applied from the server's own copy (the ItineraryChat row), so
 * the app can only pick among them, never change what they say.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 30 * 1000;
// How long suggestions can wait for Apply.
const PROPOSAL_TTL_MS = 60 * 60 * 1000;
const DEFAULT_USER_CHATS_PER_DAY = 30;
const GROUP_CHATS_PER_DAY = 100;
const GLOBAL_CHATS_PER_DAY = 3000;
const DEFAULT_TZ = 'Asia/Kolkata';
const FALLBACK_ICON = 'location-outline';
// Field limits of the ItineraryDay model, and of a reply.
const MAX_TITLE = 200;
const MAX_LOCATION = 200;
const MAX_NOTE = 300;
const MAX_REPLY = 600;
const FIELDS = ['time', 'endTime', 'title', 'location', 'icon', 'note'];
// An answer OpenAI gave but that cannot be used: the member is asked to rephrase.
const UNREADABLE = new Set(['REFUSED', 'TRUNCATED', 'BAD_OUTPUT', 'EMPTY']);

const NO_DAYS_REPLY = 'This trip has no itinerary yet. Plan it with AI first, then ask me to change it.';
const UNCLEAR_REPLY = 'Sorry, I could not work that out. Try saying it another way.';
const CHANGES_REPLY = 'Here is what I would change.';
const NOTHING_REPLY = 'I did not find anything to change.';

const POPULATE = [{ path: 'createdBy', select: 'name avatar' }];

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock aiItineraryChat.service outside.respond');
};

// Every call that leaves the server goes through here, so tests replace it.
const outside = {
  respond: env.nodeEnv === 'test' ? refuseInTests : (body) => ai.respondOnce(body, { timeoutMs: TIMEOUT_MS }),
};

// ---- Errors ----------------------------------------------------------------------

const notConfigured = () =>
  new ApiError(503, 'AI itinerary planning is not set up on the server yet.', { code: 'AI_NOT_CONFIGURED' });
const unavailable = () =>
  new ApiError(503, aiItineraryService.ERROR_MESSAGES.AI_UNAVAILABLE, { code: 'AI_UNAVAILABLE' });
const tripOnly = () =>
  new ApiError(400, 'AI itineraries are only available for trip groups.', { code: 'AI_TRIP_ONLY' });
const alreadyApplied = () =>
  new ApiError(409, 'These changes were already applied.', { code: 'AI_CHAT_APPLIED' });
const notFound = () =>
  new ApiError(404, 'These suggestions are no longer available. Ask again.', { code: 'AI_CHAT_NOT_FOUND' });

// ---- Checks before OpenAI is asked ----------------------------------------------

const userChatsPerDay = () => {
  const perDay = Number(integrations.openai().itineraryChatsPerDay);
  return Number.isFinite(perDay) && perDay >= 0 ? perDay : DEFAULT_USER_CHATS_PER_DAY;
};

// Counted from the rows, so the caps hold across restarts and instances.
const assertWithinCaps = async (userId, groupId) => {
  const lastDay = { createdAt: { $gte: new Date(Date.now() - DAY_MS) } };
  const scopes = [
    {
      scope: 'user',
      filter: { user: userId },
      cap: userChatsPerDay(),
      message: "You have reached today's limit for chatting with the AI planner. Try again tomorrow.",
    },
    {
      scope: 'group',
      filter: { group: groupId },
      cap: GROUP_CHATS_PER_DAY,
      message: "This group has reached today's limit for chatting with the AI planner. Try again tomorrow.",
    },
  ];
  for (const { scope, filter, cap, message } of scopes) {
    // eslint-disable-next-line no-await-in-loop
    const rows = await ItineraryChat.find({ ...filter, ...lastDay }).select('createdAt').lean();
    if (rows.length >= cap) {
      const retryAfter = aiItineraryService.retryAfterSeconds(rows.map((row) => row.createdAt), cap);
      throw new ApiError(429, message, { code: 'AI_LIMIT', data: { retryAfter, scope } });
    }
  }
  if ((await ItineraryChat.countDocuments(lastDay)) >= GLOBAL_CHATS_PER_DAY) throw unavailable();
};

// The same answer charge() would give at Apply, given before any money is spent.
const assertCanPay = async (userId) => {
  const price = walletService.priceOf(await walletService.getSettings(), 'ai_itinerary');
  if (!(price > 0)) return;
  const balance = Math.max(await walletService.balanceOf(userId), 0);
  if (balance < price) {
    throw new ApiError(402, `This needs ${price} credits. You have ${balance}.`, {
      code: 'NO_CREDITS',
      data: { needed: price, balance, feature: 'ai_itinerary' },
    });
  }
};

// The member's date, for "tomorrow" and "today". India when the app sends no zone.
const todayIn = (tz) => {
  for (const zone of [tz, DEFAULT_TZ]) {
    if (!zone) continue;
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
    } catch {
      // Not a time zone: try the next one.
    }
  }
  return new Date().toISOString().slice(0, 10);
};

// ---- Reading the answer (pure, exported for tests) --------------------------------

const textOf = (value, max) => clean(value).slice(0, max).trim();

const timeOf = (value) => {
  const time = clean(value);
  return TIME_12H.test(time) ? time : '';
};

const fieldsOf = (activity) => ({
  time: activity.time ?? '',
  endTime: activity.endTime ?? '',
  title: activity.title ?? '',
  location: activity.location ?? '',
  icon: activity.icon || FALLBACK_ICON,
  note: activity.note ?? '',
});

const snapshot = (activity) => ({ _id: String(activity._id), ...fieldsOf(activity), done: activity.done ?? null });

// A new activity, as the model wrote it.
const freshActivity = (raw) => ({
  time: timeOf(raw?.time),
  endTime: timeOf(raw?.endTime),
  title: textOf(raw?.title, MAX_TITLE),
  location: textOf(raw?.location, MAX_LOCATION),
  icon: ICONS.includes(raw?.icon) ? raw.icon : FALLBACK_ICON,
  note: textOf(raw?.note, MAX_NOTE),
});

// A text field of an update. When the model copied the current value, the
// current value is kept as it is: cleaning would otherwise take a member's own
// link or line break out of a field nobody asked to change.
const textAfter = (raw, current, max) => {
  const said = textOf(raw, max);
  return said === textOf(current, max) ? current ?? '' : said;
};

// A time of an update. The schema only lets the model write "9:30 AM" or
// nothing, so a time saved in another way ("09:30") is kept when the model
// wrote the same minute, or nothing.
const timeAfter = (raw, current, emptyKeeps) => {
  const said = timeOf(raw);
  if (!said) return emptyKeeps ? current ?? '' : '';
  if (current && timeToMinutes(said) === timeToMinutes(current)) return current;
  return said;
};

const updatedActivity = (raw, current) => {
  const title = textAfter(raw?.title, current.title, MAX_TITLE);
  // An icon outside the model's list could not have been copied, so it stays.
  const icon = ICONS.includes(current.icon) && ICONS.includes(raw?.icon) ? raw.icon : current.icon || FALLBACK_ICON;
  return {
    // No start time means "as it is": a time is never taken away by chat.
    time: timeAfter(raw?.time, current.time, true),
    // No end time means open-ended, unless the current one is in a form the
    // model could not copy.
    endTime: timeAfter(raw?.endTime, current.endTime, !TIME_12H.test(current.endTime ?? '')),
    title: title || current.title,
    location: textAfter(raw?.location, current.location, MAX_LOCATION),
    icon,
    note: textAfter(raw?.note, current.note, MAX_NOTE),
  };
};

/**
 * Turns the model's answer into changes that are safe to show and to apply:
 * every day and activity checked against `refs` (see buildChatFacts), every
 * field cleaned, at most one change per activity, and updates that change
 * nothing dropped. Resolves to { reply, changes: [{ ref, action, day, current,
 * activity }] } where `current` is the activity as it is now (null for an add).
 */
const shapeAnswer = (data, { days, refs }) => {
  const byNumber = new Map(days.map((day) => [day.dayNumber, day]));
  const seen = new Set();
  const changes = [];

  for (const raw of Array.isArray(data?.changes) ? data.changes : []) {
    if (changes.length >= MAX_CHANGES) break;
    if (!ACTIONS.includes(raw?.action)) continue;

    if (raw.action === 'add') {
      const day = byNumber.get(raw.day);
      const activity = freshActivity(raw);
      if (day && activity.title) changes.push({ action: 'add', day, current: null, activity });
      continue;
    }

    // The ref names the day as well, so a wrong `day` next to a right ref is forgiven.
    const ref = typeof raw.ref === 'string' ? raw.ref.trim() : '';
    const target = refs.get(ref);
    // One change per activity: a second would apply on top of a state the member never saw.
    if (!target || seen.has(ref)) continue;
    seen.add(ref);
    const current = target.activity;

    if (raw.action === 'remove') {
      changes.push({ action: 'remove', day: target.day, current, activity: fieldsOf(current) });
      continue;
    }
    const activity = updatedActivity(raw, current);
    const before = fieldsOf(current);
    if (FIELDS.every((field) => activity[field] === before[field])) continue;
    changes.push({ action: 'update', day: target.day, current, activity });
  }

  const numbered = changes.map((change, index) => ({ ref: `c${index + 1}`, ...change }));
  const reply = textOf(data?.reply, MAX_REPLY) || (numbered.length ? CHANGES_REPLY : NOTHING_REPLY);
  return { reply, changes: numbered };
};

// A change as the app gets it.
const changeToClient = ({ ref, action, day, current, activity }) => ({
  id: ref,
  action,
  dayId: String(day._id),
  dayNumber: day.dayNumber,
  dayTitle: day.title,
  activity: current ? { _id: String(current._id), ...activity } : { ...activity },
  before: current ? snapshot(current) : null,
});

// A change as it is kept for Apply.
const changeToRow = ({ ref, action, day, current, activity }) => ({
  ref,
  action,
  day: day._id,
  activityId: current?._id ?? null,
  activity,
});

// ---- POST /groups/:groupId/itinerary/ai/chat ---------------------------------------

const keepFailure = (row) =>
  ItineraryChat.create(row).catch((err) => console.error('[ai-chat] row not saved:', err.message));

/**
 * One chat message. Resolves to { reply, changes, proposalId }: proposalId
 * names the suggestions for Apply, and is null when there are none.
 */
const chat = async (userId, groupId, { message, history, tz } = {}) => {
  if (!ai.isConfigured()) throw notConfigured();
  if (ai.isBreakerOpen()) throw unavailable();

  const group = await groupService.getGroupForMember(groupId, userId);
  if (group.groupType !== 'trip') throw tripOnly();
  await aiItineraryService.assertNotGenerating(groupId);

  const days = await ItineraryDay.find({ group: groupId }).sort({ dayNumber: 1 }).lean();
  // Nothing to change yet, and no reason to pay OpenAI to say so.
  if (!days.length) return { reply: NO_DAYS_REPLY, changes: [], proposalId: null };

  await assertWithinCaps(userId, groupId);
  await assertCanPay(userId);

  const [stays, attractions, latestJob] = await Promise.all([
    Stay.find({ group: groupId }).select('name address checkIn checkOut status').lean(),
    Attraction.find({ group: groupId }).select('name category savedBy').lean(),
    ItineraryJob.findOne({ group: groupId }).sort({ startedAt: -1 }).select('prefs').lean(),
  ]);
  const { facts, refs } = buildChatFacts({
    group,
    days,
    stays,
    attractions,
    prefs: latestJob?.prefs,
    today: todayIn(tz),
  });

  const model = integrations.openai().model;
  const started = Date.now();
  let result;
  try {
    result = await outside.respond(buildChatRequest({ model, facts, history, message, userId }));
  } catch (err) {
    if (!(err instanceof ai.AiError)) throw err;
    const ms = Date.now() - started;
    // Kept only when OpenAI may have charged for it: those are what the caps count.
    if (err.billed) {
      await keepFailure({
        group: groupId,
        user: userId,
        status: 'failed',
        errorCode: err.kind,
        aiModel: err.aiModel ?? model,
        usage: err.usage,
        ms,
      });
    }
    if (UNREADABLE.has(err.kind)) return { reply: UNCLEAR_REPLY, changes: [], proposalId: null };
    console.error(`[ai-chat] OpenAI call failed (${err.kind}) after ${ms} ms`);
    const code = aiItineraryService.codeFor(err.kind);
    throw new ApiError(503, aiItineraryService.ERROR_MESSAGES[code] ?? aiItineraryService.ERROR_MESSAGES.AI_FAILED, {
      code,
    });
  }

  const ms = Date.now() - started;
  const { reply, changes } = shapeAnswer(result.data, { days, refs });
  const row = await ItineraryChat.create({
    group: groupId,
    user: userId,
    status: changes.length ? 'proposed' : 'answered',
    reply,
    changes: changes.map(changeToRow),
    aiModel: result.aiModel ?? model,
    usage: result.usage,
    ms,
  });
  console.log(`[ai-chat] ${changes.length} change(s) suggested in ${ms} ms (${result.aiModel ?? model})`);
  return {
    reply,
    changes: changes.map(changeToClient),
    proposalId: changes.length ? String(row._id) : null,
  };
};

// ---- POST /groups/:groupId/itinerary/ai/chat/apply -----------------------------------

const memberName = (group, userId) =>
  group.members.find((member) => member._id.equals(userId))?.name ?? 'A member';

const countText = (count) => `${count} change${count === 1 ? '' : 's'}`;

/**
 * Writes the suggestions of `proposalId` to the itinerary: those named in
 * `changes` (by `id`), or all of them. A change whose day or activity has gone
 * since is skipped. Charged once, after the checks and before the writes, and
 * given back if the writes fail. Resolves to { applied, skipped, creditsUsed,
 * days } with every day of the itinerary as it now stands.
 */
const apply = async (userId, groupId, { proposalId, changes: picked } = {}) => {
  const group = await groupService.getGroupForMember(groupId, userId);
  if (group.groupType !== 'trip') throw tripOnly();
  await aiItineraryService.assertNotGenerating(groupId);

  // Only the member who asked can apply: the conversation was theirs.
  const row = await ItineraryChat.findOne({ _id: proposalId, group: groupId, user: userId });
  if (!row || !row.changes.length) throw notFound();
  if (row.status === 'applied' || row.status === 'applying') throw alreadyApplied();
  if (row.status !== 'proposed') throw notFound();
  if (Date.now() - row.createdAt.getTime() > PROPOSAL_TTL_MS) {
    throw new ApiError(409, 'These suggestions are more than an hour old. Ask again.', { code: 'AI_CHAT_EXPIRED' });
  }

  let chosen = row.changes;
  if (picked) {
    const ids = new Set(picked.map((change) => change.id));
    const unknown = [...ids].filter((id) => !row.changes.some((change) => change.ref === id));
    if (unknown.length) {
      throw new ApiError(400, 'Some of these changes are not part of the suggestions.', {
        code: 'AI_CHAT_UNKNOWN_CHANGE',
        data: { unknown },
      });
    }
    chosen = row.changes.filter((change) => ids.has(change.ref));
  }

  // Checked against the itinerary as it is now: members may have edited it since.
  const dayIds = [...new Set(chosen.map((change) => String(change.day)))];
  const days = await ItineraryDay.find({ _id: { $in: dayIds }, group: groupId });
  const dayById = new Map(days.map((day) => [String(day._id), day]));
  const usable = [];
  const skipped = [];
  for (const change of chosen) {
    const day = dayById.get(String(change.day));
    if (!day) {
      skipped.push({ id: change.ref, reason: 'DAY_GONE' });
    } else if (change.action !== 'add' && !day.activities.id(change.activityId)) {
      skipped.push({ id: change.ref, reason: 'ACTIVITY_GONE' });
    } else {
      usable.push({ change, day });
    }
  }
  if (!usable.length) {
    throw new ApiError(409, 'The itinerary has changed since, so none of these can be applied. Ask again.', {
      code: 'AI_CHAT_OUT_OF_DATE',
      data: { skipped },
    });
  }

  // Claimed before charging, so two taps on Apply charge and apply once.
  const claimed = await ItineraryChat.findOneAndUpdate(
    { _id: row._id, status: 'proposed' },
    { $set: { status: 'applying' } },
    { new: true }
  );
  if (!claimed) throw alreadyApplied();

  const chargeKey = `aichat:${row._id}`;
  let charged;
  try {
    charged = await walletService.charge(userId, { feature: 'ai_itinerary', key: chargeKey, ref: String(row._id) });
  } catch (err) {
    // Not enough credits (or the wallet was busy): nothing written, Apply can be tried again.
    await ItineraryChat.updateOne({ _id: row._id, status: 'applying' }, { $set: { status: 'proposed' } });
    throw err;
  }

  try {
    for (const { change, day } of usable) {
      const fields = fieldsOf(change.activity);
      if (change.action === 'add') day.activities.push(fields);
      else if (change.action === 'remove') day.activities.id(change.activityId).deleteOne();
      else day.activities.id(change.activityId).set(fields);
    }
    for (const day of new Set(usable.map((entry) => entry.day))) {
      day.activities = sortByTime(day.activities);
      // eslint-disable-next-line no-await-in-loop
      await day.save();
    }
  } catch (err) {
    if (charged) await walletService.refundQuietly(chargeKey);
    await ItineraryChat.updateOne({ _id: row._id }, { $set: { status: 'failed', errorCode: 'APPLY_FAILED' } }).catch(
      () => {}
    );
    throw err;
  }

  await ItineraryChat.updateOne(
    { _id: row._id },
    { $set: { status: 'applied', appliedAt: new Date(), appliedCount: usable.length, charged: Boolean(charged) } }
  );
  realtime.emitToGroup(String(groupId), 'itinerary:updated', { groupId: String(groupId) });
  // Built from our own data only: what the model wrote stays in the itinerary.
  try {
    await messageService.postSystem(
      groupId,
      `${memberName(group, userId)} changed the itinerary with AI (${countText(usable.length)})`
    );
  } catch (err) {
    console.error('[ai-chat] chat line not posted:', err.message);
  }

  return {
    applied: usable.length,
    skipped,
    creditsUsed: charged ? Math.abs(charged.amount) : 0,
    days: await ItineraryDay.find({ group: groupId }).populate(POPULATE).sort({ dayNumber: 1 }),
  };
};

module.exports = {
  outside,
  chat,
  apply,
  shapeAnswer,
  todayIn,
  PROPOSAL_TTL_MS,
  GROUP_CHATS_PER_DAY,
  NO_DAYS_REPLY,
  UNCLEAR_REPLY,
};
