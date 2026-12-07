import DaizoWatch from '../../modules/daizo-watch';
import { API_BASE_URL } from '../api/client';
import { getToken } from '../api/sessionToken';
import { groupTypeMeta } from './groupTypes';

/**
 * Keeps the Apple Watch app signed in and its group list current. The watch
 * has no sign-in of its own: it uses this phone's session. Called whenever
 * Home loads its groups, and with null on sign out. Does nothing without a
 * paired watch that has the app, or on Android.
 */
export const syncWatch = async (user, groups) => {
  if (!DaizoWatch) return;
  try {
    if (!user) {
      DaizoWatch.sendContext({});
      return;
    }
    if (!DaizoWatch.isWatchAppInstalled()) return;
    const token = await getToken();
    if (!token) return;
    DaizoWatch.sendContext({
      token,
      apiBase: API_BASE_URL,
      userName: user.name ?? '',
      groups: (groups ?? []).slice(0, 30).map((group) => ({
        id: String(group._id),
        name: group.name ?? 'Group',
        emoji: groupTypeMeta(group.groupType).emoji,
        members: Array.isArray(group.members) ? group.members.length : 0,
      })),
    });
  } catch {
    // The watch catches up on the next sync.
  }
};
