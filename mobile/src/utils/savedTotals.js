import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The last totals a screen showed, kept on the phone so the screen opens with
 * its numbers straight away and puts the server's answer over them when it
 * comes (Home's balance, My spending, Group expenses, a group's Expenses tab).
 * Each account has its own (the user id is part of the key), and signing out
 * clears them all.
 *
 * Also here: the amount each CountUpAmount last showed in this run of the app,
 * so a number counts up only the first time or when it really changes.
 */
const PREFIX = 'daizo.totals.';
const memory = new Map();

export const shownAmounts = new Map();

const keyOf = (userId, name) => `${PREFIX}${userId}.${name}`;

export const peekSaved = (userId, name) => (userId && name ? memory.get(keyOf(userId, name)) : undefined);

export const readSaved = async (userId, name) => {
  if (!userId || !name) return undefined;
  const key = keyOf(userId, name);
  if (memory.has(key)) return memory.get(key);
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw == null) return undefined;
    // A newer answer saved while this was being read wins.
    if (!memory.has(key)) memory.set(key, JSON.parse(raw));
    return memory.get(key);
  } catch {
    return undefined;
  }
};

export const writeSaved = (userId, name, value) => {
  if (!userId || !name || value == null) return;
  const key = keyOf(userId, name);
  const json = JSON.stringify(value);
  const same = memory.has(key) && JSON.stringify(memory.get(key)) === json;
  memory.set(key, value);
  if (!same) AsyncStorage.setItem(key, json).catch(() => {});
};

export const clearSaved = async () => {
  memory.clear();
  shownAmounts.clear();
  try {
    const keys = await AsyncStorage.getAllKeys();
    const ours = keys.filter((key) => key.startsWith(PREFIX));
    if (ours.length) await AsyncStorage.multiRemove(ours);
  } catch {
    // Best effort: the next account cannot read them anyway (other user id).
  }
};
