const asyncHandler = require('../utils/asyncHandler');
const inviteService = require('../services/invite.service');

const searchUsers = asyncHandler(async (req, res) => {
  const users = await inviteService.searchUsers(req.user._id, req.query.q);
  res.json({ success: true, data: { users } });
});

const matchContacts = asyncHandler(async (req, res) => {
  const matches = await inviteService.matchContacts(req.user._id, req.body);
  res.json({ success: true, data: { matches } });
});

const addMember = asyncHandler(async (req, res) => {
  const group = await inviteService.addMember(req.params.groupId, req.user, req.body.userId);
  res.status(201).json({ success: true, data: { group } });
});

const inviteContacts = asyncHandler(async (req, res) => {
  const results = await inviteService.inviteContacts(req.params.groupId, req.user, req.body.contacts);
  res.json({ success: true, data: { results } });
});

const listPending = asyncHandler(async (req, res) => {
  const invites = await inviteService.listPending(req.user);
  res.json({ success: true, data: { invites } });
});

const acceptInvite = asyncHandler(async (req, res) => {
  const group = await inviteService.acceptInvite(req.user, req.params.inviteId);
  res.json({ success: true, data: { group } });
});

const declineInvite = asyncHandler(async (req, res) => {
  await inviteService.declineInvite(req.user, req.params.inviteId);
  res.json({ success: true, message: 'Invite dismissed' });
});

module.exports = {
  searchUsers,
  matchContacts,
  addMember,
  inviteContacts,
  listPending,
  acceptInvite,
  declineInvite,
};
