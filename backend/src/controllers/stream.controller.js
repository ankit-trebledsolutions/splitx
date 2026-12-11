const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const streamService = require('../services/stream.service');
const messageService = require('../services/message.service');
const groupService = require('../services/group.service');
const callRing = require('../services/callRing.service');
const callBilling = require('../services/callBilling.service');

const getToken = asyncHandler(async (req, res) => {
  const data = await streamService.issueToken(req.user);
  res.json({ success: true, data });
});

// Posts a "call started" / "Call ended" activity card into the group chat, the
// same way creating a task or reminder does, and makes the other members'
// phones ring (or stop ringing). Called by the app when a call's first
// participant joins and when its last participant leaves.
// Admin controls: nobody, admins included, can start a call while calls are off.
const assertCallsAllowed = (group) => {
  if (group?.callsDisabled) {
    throw new ApiError(403, 'Sorry, this feature is disabled by your admin.', { code: 'CALLS_DISABLED' });
  }
};

const callEvent = asyncHandler(async (req, res) => {
  const { groupId, event, video } = req.body;
  // Authorize: only a member of the group may post its call activity.
  const group = await groupService.getGroupForMember(groupId, req.user._id);
  // Older apps announce the call here and ring everyone: not while calls are off.
  // "ended" still goes through, so a call already running can finish.
  if (event === 'started') assertCallsAllowed(group);

  const kind = video === true ? 'video call' : video === false ? 'voice call' : 'call';
  const text = event === 'started' ? `${req.user.name} started a ${kind}` : 'Call ended';
  // Before the phones ring, so whoever joins finds the kind on the call.
  if (event === 'started' && typeof video === 'boolean') await streamService.setCallKind(groupId, video);
  const message = await messageService.postSystem(groupId, text);

  // Not awaited: like every push, ringing must not slow the request down.
  if (event === 'started') callRing.ring({ group, caller: req.user, video });
  else {
    callRing.end({ group, by: req.user });
    // Stops the bill. Only a hint: the billing sweep checks with Stream.
    await callBilling.ended(groupId);
  }

  res.json({ success: true, data: { message } });
});

// Asked by the app before it joins a group's call, whether starting it or
// joining one already on: only a member gets past getGroupForMember, and the
// call's Stream members are then made the group's members, so Stream lets this
// person in and nobody outside the group. Answers { live }.
const callJoin = asyncHandler(async (req, res) => {
  const group = await groupService.getGroupForMember(req.body.groupId, req.user._id);
  const data = await streamService.prepareCall(group, req.user);
  res.json({ success: true, data });
});

// Asked by the app just before it starts a call in an empty room: charges the
// first block, or answers 402 NO_CREDITS so the phone never joins or rings
// anyone. Free calls answer { billed: false }.
const callStart = asyncHandler(async (req, res) => {
  // Checked before billing: nobody rings and nothing is charged.
  assertCallsAllowed(await groupService.getGroupForMember(req.body.groupId, req.user._id));
  const data = await callBilling.start(req.user._id, req.body.groupId);
  res.json({ success: true, data });
});

module.exports = { getToken, callEvent, callJoin, callStart };
