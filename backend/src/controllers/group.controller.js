const asyncHandler = require('../utils/asyncHandler');
const groupService = require('../services/group.service');
const groupDeletionService = require('../services/groupDeletion.service');

const createGroup = asyncHandler(async (req, res) => {
  const group = await groupService.createGroup(req.user._id, req.body);
  res.status(201).json({ success: true, data: { group } });
});

const updateGroup = asyncHandler(async (req, res) => {
  const group = await groupService.updateGroup(req.params.groupId, req.user._id, req.body);
  res.json({ success: true, data: { group } });
});

const listGroups = asyncHandler(async (req, res) => {
  const groups = await groupService.listGroupsForUser(req.user._id);
  res.json({ success: true, data: { groups } });
});

const getGroup = asyncHandler(async (req, res) => {
  const group = await groupService.getGroupForMember(req.params.groupId, req.user._id);
  res.json({ success: true, data: { group } });
});

const joinGroup = asyncHandler(async (req, res) => {
  const group = await groupService.joinGroupByCode(req.user._id, req.body.inviteCode);
  res.json({ success: true, data: { group } });
});

// What an invite link leads to, for the Join screen, without joining.
const previewInvite = asyncHandler(async (req, res) => {
  const invite = await groupService.previewInvite(req.params.code, req.user._id);
  res.json({ success: true, data: { invite } });
});

const leaveGroup = asyncHandler(async (req, res) => {
  await groupService.leaveGroup(req.params.groupId, req.user._id, req.body);
  res.json({ success: true, message: 'Left group' });
});

// Admin only. Everything in the group goes with it, for every member.
const deleteGroup = asyncHandler(async (req, res) => {
  await groupDeletionService.deleteGroup(req.params.groupId, req.user._id);
  res.json({ success: true, message: 'Group deleted' });
});

const removeMember = asyncHandler(async (req, res) => {
  await groupService.removeMember(req.params.groupId, req.user._id, req.params.memberId);
  res.json({ success: true, message: 'Member removed' });
});

// Admins only: "Make group admin" / "Dismiss as admin" on a member's profile.
const setMemberRole = asyncHandler(async (req, res) => {
  const group = await groupService.setMemberRole(
    req.params.groupId,
    req.user._id,
    req.params.memberId,
    req.body.role
  );
  res.json({ success: true, data: { group } });
});

const setMuted = asyncHandler(async (req, res) => {
  const data = await groupService.setMuted(req.params.groupId, req.user._id, req.body.muted);
  res.json({ success: true, data });
});

const setDestination = asyncHandler(async (req, res) => {
  const group = await groupService.setDestination(req.params.groupId, req.user._id, req.body);
  res.json({ success: true, data: { group } });
});

const getBalances = asyncHandler(async (req, res) => {
  const data = await groupService.getBalances(req.params.groupId, req.user._id);
  res.json({ success: true, data });
});

const updateSettings = asyncHandler(async (req, res) => {
  const group = await groupService.updateSettings(req.params.groupId, req.user._id, req.body);
  res.json({ success: true, data: { group } });
});

const setSimplifyDebts = asyncHandler(async (req, res) => {
  const data = await groupService.setSimplifyDebts(req.params.groupId, req.user._id, req.body.enabled);
  res.json({ success: true, data });
});

const recordPayment = asyncHandler(async (req, res) => {
  const data = await groupService.recordPayment(req.params.groupId, req.user._id, req.body);
  res.status(201).json({ success: true, data });
});

const getContributions = asyncHandler(async (req, res) => {
  const data = await groupService.getContributions(req.params.groupId, req.user._id);
  res.json({ success: true, data });
});

module.exports = {
  createGroup,
  updateGroup,
  listGroups,
  getGroup,
  joinGroup,
  previewInvite,
  leaveGroup,
  deleteGroup,
  removeMember,
  setMemberRole,
  updateSettings,
  setMuted,
  setDestination,
  getBalances,
  setSimplifyDebts,
  recordPayment,
  getContributions,
};
