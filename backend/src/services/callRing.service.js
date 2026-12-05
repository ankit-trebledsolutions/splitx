const pushService = require('./push.service');
const voipPush = require('./voipPush.service');
const realtime = require('../realtime/socket');

/**
 * Makes a group call ring on its members' phones.
 *
 * The call itself lives in Stream, which does not know who ought to be told.
 * The app says when the first person joins a group's call and when the last
 * one leaves (stream.controller); this turns those two moments into "ring" and
 * "stop ringing" on everyone else's phone.
 *
 * Both go out as silent pushes, carrying only data. That is deliberate for the
 * ring: a push with a title is shown by Android's own push library whenever
 * the app is in the background, and the app never hears of it. A silent push
 * is always handed to the app, whose native side then rings like a phone call
 * (SplixMessagingService). An iPhone, or an older Android build, has no such
 * side: there the app's background task turns the data into an ordinary
 * notification, with the words sent in `text`. Both also go over the socket,
 * which is quicker while the app is open; the phone ignores whichever of the
 * two arrives second.
 *
 * An iPhone whose app has handed over a VoIP token (voipPush.service) is rung
 * through Apple instead, with the iPhone's own call screen, and gets no call
 * pushes through Expo. Apple requires such a phone to show a call for every
 * VoIP push it gets, so "stop ringing" goes to it only while it could still be
 * ringing: within RING_SECONDS of the ring it was sent. Later than that the
 * phone has stopped by itself.
 */
const TYPE = 'call';

// How long a phone rings before the call counts as missed (CallCenter.RING_MS
// in the app). A ring that cannot reach a phone within that time is dropped
// rather than delivered late, for a call that may be long over.
const RING_SECONDS = 45;

// A second "started" for the same group this soon is the same call: two people
// pressing the button together, or the app sending it again.
const SAME_CALL_MS = 15 * 1000;

const idOf = (value) => String(value?._id ?? value);

// However calls come and go, a group's phones ring at most this many times in
// this long. Kept apart from the same-call memory, which end() clears so that a
// new call rings straight away: without this, a phone posting "started" and
// "ended" in turn would ring every member full-screen again and again.
const RING_LIMIT = 6;
const RING_WINDOW_MS = 5 * 60 * 1000;

// groupId -> when its phones were last told to ring.
const lastRing = new Map();
// groupId -> when they rang within the last RING_WINDOW_MS. Never cleared by end().
const recentRings = new Map();
// groupId -> { at, to }: the last ring, and whom it was sent to, until end().
const lastRung = new Map();

// After this long a phone has stopped ringing for a call by itself; a little
// over RING_SECONDS, for the time the ring took to arrive.
const STILL_RINGING_MS = (RING_SECONDS + 10) * 1000;

const ringsWithin = (groupId, now) =>
  (recentRings.get(groupId) ?? []).filter((at) => now - at < RING_WINDOW_MS);

const forgetOldRings = (now) => {
  if (lastRing.size >= 500) {
    for (const [groupId, at] of lastRing) {
      if (now - at >= SAME_CALL_MS) lastRing.delete(groupId);
    }
  }
  if (recentRings.size >= 500) {
    for (const groupId of recentRings.keys()) {
      if (!ringsWithin(groupId, now).length) recentRings.delete(groupId);
    }
  }
  if (lastRung.size >= 500) {
    for (const [groupId, ring] of lastRung) {
      if (now - ring.at > STILL_RINGING_MS) lastRung.delete(groupId);
    }
  }
};

/**
 * Sends `data` to these people's phones: through Apple to iPhones with a VoIP
 * token among `viaApple` (all of them when not given), and through Expo to
 * every other phone. iPhones with a VoIP token get nothing through Expo, unless
 * Apple could not be asked: then they are rung the old way.
 */
const deliver = async (to, data, { now, viaApple } = {}) => {
  const devices = await voipPush.devicesOf(to).catch((err) => {
    console.error('Call ring: VoIP phones not looked up:', err.message);
    return [];
  });
  const skipTokens = devices.map((device) => device.pushToken).filter(Boolean);
  const ringing = viaApple ? devices.filter((device) => viaApple.has(device.userId)) : devices;
  const options = { silent: true, ttl: RING_SECONDS };

  const [, apple] = await Promise.all([
    pushService.sendToUsers(to, { data }, skipTokens.length ? { ...options, skipTokens } : options),
    voipPush.sendCall(ringing, data, { expiresAt: now + RING_SECONDS * 1000 }),
  ]);
  const retry = apple.failed.map((device) => device.pushToken).filter(Boolean);
  if (retry.length) await pushService.sendToTokens(retry, { data }, options);
};

/**
 * Everyone in the group except the caller, and except those who muted it: a
 * muted group does not ring, the same as its reminders.
 */
const ringersOf = (group, callerId) => {
  const muted = new Set((group.mutedBy ?? []).map(idOf));
  return group.members.map(idOf).filter((id) => id !== idOf(callerId) && !muted.has(id));
};

const describe = (video) => {
  if (video === true) return 'group video call';
  if (video === false) return 'group voice call';
  return 'group call';
};

/**
 * The first person has joined: ring the others. `video` is whether they
 * started it with the camera on; an app from before calls rang does not say,
 * and the phones are then told only that it is a call.
 *
 * Resolves to what was sent, or null when this is the call already ringing,
 * or the group has rung RING_LIMIT times in the last RING_WINDOW_MS (the call
 * itself goes ahead; only the phones stay quiet). Never throws: a ring that
 * fails must not fail the call.
 */
const ring = async ({ group, caller, video, now = Date.now() }) => {
  try {
    const groupId = idOf(group);
    const previous = lastRing.get(groupId);
    if (previous !== undefined && now - previous < SAME_CALL_MS) return null;
    const recent = ringsWithin(groupId, now);
    if (recent.length >= RING_LIMIT) {
      // Said in the log: a call whose phones stay quiet is otherwise a mystery.
      console.warn(`Call ring skipped: group ${groupId} has rung ${recent.length} times in the last ${RING_WINDOW_MS / 60000} minutes`);
      return null;
    }
    forgetOldRings(now);
    lastRing.set(groupId, now);
    recentRings.set(groupId, [...recent, now]);

    const to = ringersOf(group, caller);
    if (!to.length) console.warn(`Call ring: nobody to ring in group ${groupId} (alone, or everyone muted it)`);
    const kind = typeof video === 'boolean' ? video : null;
    const data = {
      type: TYPE,
      action: 'ring',
      groupId,
      groupName: group.name,
      callerId: idOf(caller),
      callerName: caller.name,
      video: kind,
      // For a phone that cannot ring: the notification it shows instead.
      text: `${caller.name} started a ${describe(kind)}`,
      at: now,
    };

    lastRung.set(groupId, { at: now, to: new Set(to) });

    for (const userId of to) realtime.emitToUser(userId, 'call:ring', data);
    await deliver(to, data, { now });
    return { to, data };
  } catch (err) {
    console.error('Call ring failed:', err.message);
    return null;
  }
};

/**
 * The last person has left: phones still ringing stop, and show the call as
 * missed. Sent to those who muted the group as well; a phone that is not
 * ringing does nothing with it. Never throws.
 */
const end = async ({ group, by, now = Date.now() }) => {
  try {
    const groupId = idOf(group);
    // The next call in this group is a new one, however soon it starts (within
    // RING_LIMIT, which this leaves alone).
    lastRing.delete(groupId);
    const rung = lastRung.get(groupId);
    lastRung.delete(groupId);

    const to = group.members.map(idOf).filter((id) => id !== idOf(by));
    const data = { type: TYPE, action: 'end', groupId, at: now };

    // Only iPhones that may still be ringing for it are told through Apple.
    const stillRinging = rung && now - rung.at <= STILL_RINGING_MS ? rung.to : new Set();

    for (const userId of to) realtime.emitToUser(userId, 'call:end', data);
    await deliver(to, data, { now, viaApple: stillRinging });
    return { to, data };
  } catch (err) {
    console.error('Call end not sent:', err.message);
    return null;
  }
};

module.exports = { TYPE, RING_SECONDS, SAME_CALL_MS, RING_LIMIT, RING_WINDOW_MS, STILL_RINGING_MS, ringersOf, ring, end };
