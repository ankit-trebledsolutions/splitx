import client from './client';

export const fetchGroups = async () => {
  const { data } = await client.get('/groups');
  return data.data.groups;
};

export const fetchGroup = async (groupId) => {
  const { data } = await client.get(`/groups/${groupId}`);
  return data.data.group;
};

export const createGroup = async (payload) => {
  const { data } = await client.post('/groups', payload);
  return data.data.group;
};

// Admin only: which lists the group's Tasks tab shows, in order.
export const updateGroupLists = async (groupId, lists) => {
  const { data } = await client.patch(`/groups/${groupId}`, { lists });
  return data.data.group;
};

export const joinGroup = async (inviteCode) => {
  const { data } = await client.post('/groups/join', { inviteCode });
  return data.data.group;
};

// What an invite link leads to, for the Join screen, without joining:
// { code, group: { _id, name, description, groupType, location, startDate,
//   totalDays, memberCount, members: [{ _id, name, avatar }] },
//   invitedBy: { _id, name } | null, alreadyMember }
// An unknown code is a 404 with code INVITE_NOT_FOUND.
export const fetchInvitePreview = async (inviteCode) => {
  const { data } = await client.get(`/groups/invites/${encodeURIComponent(inviteCode)}`);
  return data.data.invite;
};

// newAdminId is only needed when the admin leaves a group of three or more.
export const leaveGroup = async (groupId, newAdminId) => {
  await client.post(`/groups/${groupId}/leave`, newAdminId ? { newAdminId } : {});
};

// Admin only, and final: the group goes with its chat, expenses, tasks,
// itinerary, gallery and everything else in it, for every member.
export const deleteGroup = async (groupId) => {
  await client.delete(`/groups/${groupId}`);
};

// Admin only, trips only: the destination the suggestions and the AI planner
// plan around, for a trip created without one. Resolves to the updated group.
// `payload` is { destination: { countryCode, stateCode } } for a destination
// picked from the lists, or { location } for typed text.
export const setGroupDestination = async (groupId, payload) => {
  const { data } = await client.patch(`/groups/${groupId}/destination`, payload);
  return data.data.group;
};

// Admin only. Makes a member a group admin too, or back to a member
// (several admins per group, Dec 2026). Returns the updated group.
export const setMemberAdmin = async (groupId, memberId, admin) => {
  const { data } = await client.patch(`/groups/${groupId}/members/${memberId}/role`, {
    role: admin ? 'admin' : 'member',
  });
  return data?.data?.group ?? null;
};

// Admin only.
export const removeMember = async (groupId, memberId) => {
  await client.delete(`/groups/${groupId}/members/${memberId}`);
};

export const setGroupMuted = async (groupId, muted) => {
  const { data } = await client.put(`/groups/${groupId}/mute`, { muted });
  return data.data.muted;
};

export const fetchBalances = async (groupId) => {
  const { data } = await client.get(`/groups/${groupId}/balances`);
  return data.data;
};

// Simplify debts, for the whole group: any member may switch it. Resolves to
// the new setting.
export const setSimplifyDebts = async (groupId, enabled) => {
  const { data } = await client.put(`/groups/${groupId}/simplify`, { enabled });
  return data.data.simplifyDebts;
};

// "from paid to this much", recorded by either of them (Settle up on the
// Balances card). Resolves to the group's balances after it:
// { simplifyDebts, debts: [{ from, to, amount }], you }.
export const recordPayment = async (groupId, { from, to, amount }) => {
  const { data } = await client.post(`/groups/${groupId}/payments`, { from, to, amount });
  return data.data;
};

export const fetchContributions = async (groupId) => {
  const { data } = await client.get(`/groups/${groupId}/contributions`);
  return data.data;
};

export const EXPENSE_PAGE = 50;

// One page of a group's expenses, newest first. The first page (offset 0) also
// carries `totals`, the group-wide sums the Expenses tab shows. A server from
// before paging ignores the parameters and sends the whole list, with no
// `hasMore` (nothing more to load) and no `totals` (the tab adds them up).
export const fetchExpensePage = async (groupId, { offset = 0, limit = EXPENSE_PAGE } = {}) => {
  const { data } = await client.get(`/groups/${groupId}/expenses`, { params: { limit, offset } });
  const { expenses, hasMore = false, totals = null } = data.data;
  return { expenses, hasMore, totals };
};

// Adds a later page to what is shown. An expense added meanwhile pushes the
// list down a place, so the next page can repeat one already on screen.
export const appendExpenses = (list, more) => {
  const seen = new Set(list.map((e) => e._id));
  return [...list, ...more.filter((e) => !seen.has(e._id))];
};

export const createExpense = async (groupId, payload) => {
  const { data } = await client.post(`/groups/${groupId}/expenses`, payload);
  return data.data.expense;
};

// Edit a group expense (whoever added it, or the payer). Same body as
// createExpense. A server without group edits answers 400/404/405.
export const updateGroupExpense = async (expenseId, payload) => {
  const { data } = await client.patch(`/expenses/${expenseId}`, payload);
  return data.data.expense;
};

export const fetchExpense = async (expenseId) => {
  const { data } = await client.get(`/expenses/${expenseId}`);
  return data.data.expense;
};

// Omit userId to settle your own share.
export const settleExpense = async (expenseId, userId) => {
  const { data } = await client.post(`/expenses/${expenseId}/settle`, userId ? { userId } : {});
  return data.data.expense;
};

// "Paid" by mistake: the payer or whoever added it reopens every paid share,
// anyone else their own. Shares squared by a Balances payment stay closed.
export const reopenExpense = async (expenseId) => {
  const { data } = await client.post(`/expenses/${expenseId}/reopen`);
  return data.data.expense;
};

export const deleteExpense = async (expenseId) => {
  await client.delete(`/expenses/${expenseId}`);
};

// Admin only. { chatLocked } stops everyone but admins sending messages;
// { callsDisabled } stops voice and video calls. The server posts a line in
// the chat saying who changed it and sends `group:settings` over the socket.
export const updateGroupSettings = async (groupId, patch) => {
  const { data } = await client.patch(`/groups/${groupId}/settings`, patch);
  return data.data.group ?? data.data;
};

// Who may send and call, read from the group the server sent.
export const chatLockedFor = (group, isAdmin) => Boolean(group?.chatLocked) && !isAdmin;
export const callsDisabledIn = (group) => Boolean(group?.callsDisabled);
export const CALLS_DISABLED_TEXT = 'Sorry, this feature is disabled by your admin.';
