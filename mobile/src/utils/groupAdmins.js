// Everyone who can run a group. The server is moving from one admin
// (`group.admin`) to several (`group.admins`, Dec 2026); until it sends the
// list, the single admin (or the creator) is the only one.
const idOf = (ref) => String(ref?._id ?? ref ?? '');

export const groupAdminIds = (group) => {
  if (!group) return [];
  if (Array.isArray(group.admins) && group.admins.length) return group.admins.map(idOf).filter(Boolean);
  const single = idOf(group.admin ?? group.createdBy);
  return single ? [single] : [];
};

export const isGroupAdmin = (group, userId) => Boolean(userId) && groupAdminIds(group).includes(String(userId));
