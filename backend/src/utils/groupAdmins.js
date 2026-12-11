/**
 * Who runs a group. Since Dec 2026 a group can have several admins, like
 * WhatsApp (`admins`). `admin` keeps the first of them for app builds that
 * know only one, and a group from before either field is run by its creator.
 *
 * Works on Mongoose documents and lean objects alike, with the ids populated
 * or not. Every "is this person an admin?" check on the server goes through
 * isGroupAdmin, never `group.admin === user`.
 */
const idOf = (ref) => (ref?._id ?? ref)?.toString() ?? '';

// The admins' ids as strings, first admin first, each once.
const adminIdsOf = (group) => {
  if (!group) return [];
  const list = (group.admins ?? []).map(idOf).filter(Boolean);
  if (list.length) return [...new Set(list)];
  const single = idOf(group.admin ?? group.createdBy);
  return single ? [single] : [];
};

const isGroupAdmin = (group, userId) => Boolean(userId) && adminIdsOf(group).includes(String(userId));

module.exports = { adminIdsOf, isGroupAdmin };
