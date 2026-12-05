import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SplixCalls } from '../../modules/splix-alarm';
import { registerVoipToken as sendVoipToken, removeVoipToken } from '../api/notifications.api';
import { isServerId } from './serverId';

/**
 * Group calls that ring like a phone call.
 *
 * The ringing needs no JavaScript: native code (modules/splix-alarm) takes the
 * server's push and rings even with the app closed. On Android that is a
 * silent push (SplixMessagingService, CallCenter.kt) and Daizo's own call
 * screen; on an iPhone a VoIP push from Apple (VoipPush.swift,
 * CallCenter.swift) and iOS's own call screen. This file is what the app
 * itself still has to do:
 *
 *  - pass on a ring that arrives over the socket, which is quicker than the
 *    push while the app is open (the same ring arriving both ways rings once);
 *  - join the call once the person has pressed Accept;
 *  - say which call the person is in, so that one does not ring;
 *  - on an iPhone, register the phone's VoIP token with the server.
 *
 * A build from before calls rang has none of this: there the server's push is
 * shown as the ordinary notification it looks like.
 */

// True when this build can ring for a call.
export const callsSupported = Boolean(SplixCalls);

// Someone is signed in: their groups' calls may ring on this phone. (Signing
// out stops that; see forbidIncomingCalls.)
export const allowIncomingCalls = () => {
  if (callsSupported) SplixCalls.setSignedIn();
};

/**
 * Signing out: nothing rings here until someone signs in again. On Android
 * the alarm module's clear() does it; on an iPhone that is not reached below
 * iOS 26 (no AlarmKit), so it is said here.
 */
export const forbidIncomingCalls = () => {
  if (typeof SplixCalls?.setSignedOut === 'function') SplixCalls.setSignedOut();
};

// `data` is what the server sends with 'call:ring' (backend callRing.service).
// Every group id here is checked (isServerId): it is where the call leads.
export const showIncomingCall = (data) =>
  callsSupported && isServerId(data?.groupId)
    ? SplixCalls.showIncomingCall(data).catch(() => false)
    : Promise.resolve(false);

// `data` is what the server sends with 'call:end'.
export const endIncomingCall = (data) =>
  callsSupported && isServerId(data?.groupId)
    ? SplixCalls.endIncomingCall(data.groupId, Number(data.at) || 0).catch(() => {})
    : Promise.resolve();

// iPhone: the VoIP token last registered, so sign-out can drop it from the
// server without asking iOS again (which by then has forgotten it).
const VOIP_TOKEN_KEY = 'daizo.voipToken';
const hasVoip = () => Platform.OS === 'ios' && typeof SplixCalls?.getVoipToken === 'function';

// The Expo token of this phone, from the last registration: sent with the VoIP
// token so the server sends the phone each ring once, not by both routes.
let linkedPushToken = null;

/**
 * iPhone: hands this phone's VoIP token to the server, so calls ring here
 * through Apple even with the app closed. Best effort, like the Expo token:
 * without it the phone is sent the ordinary push. `pushToken` is this phone's
 * Expo token, or null when notifications are off.
 */
export const registerVoipToken = async (pushToken) => {
  if (!hasVoip()) return;
  linkedPushToken = pushToken || null;
  try {
    const token = await SplixCalls.getVoipToken();
    if (!token) return;
    await sendVoipToken(token, linkedPushToken);
    await AsyncStorage.setItem(VOIP_TOKEN_KEY, token);
  } catch (err) {
    console.warn('VoIP registration skipped:', err.message);
  }
};

// Apple handed out a new token while the app is running: registered in place of the old one.
export const refreshVoipToken = async () => {
  if (!hasVoip()) return;
  const stored = await AsyncStorage.getItem(VOIP_TOKEN_KEY).catch(() => null);
  const current = await SplixCalls.getVoipToken().catch(() => null);
  if (current && current !== stored) await registerVoipToken(linkedPushToken);
};

// Call while the auth token is still valid, i.e. before clearing the session.
export const unregisterVoipToken = async () => {
  linkedPushToken = null;
  try {
    const token = await AsyncStorage.getItem(VOIP_TOKEN_KEY);
    if (!token) return;
    await AsyncStorage.removeItem(VOIP_TOKEN_KEY);
    await removeVoipToken(token);
  } catch {
    // Offline sign-out: the phone stops asking for VoIP pushes anyway
    // (forbidIncomingCalls), so Apple soon tells the server the token is gone.
  }
};

// The call the person accepted, until the app has joined it. Kept here rather
// than in a component: the screens are mounted afresh when the connection to
// the call service comes up (StreamVideoProvider), and an answer held in
// their state would be lost with them.
let accepted = null;

/**
 * The call the person accepted and the app has still to join, as
 * { call: { groupId, groupName, video, ... }, since }, or null. The phone
 * hands an answer over once, and only shortly after Accept was pressed.
 */
export const acceptedCall = () => {
  if (!accepted && callsSupported) {
    const call = SplixCalls.takeAnsweredCall();
    if (isServerId(call?.groupId)) accepted = { call, since: Date.now() };
  }
  return accepted;
};

// Joined, given up on, or the person signed out.
export const forgetAcceptedCall = () => {
  accepted = null;
};

// Where a tap on a "missed call" notification leads, as [screen, params]. Once.
// Any app can hand the launch screen a "missed call", so a group id that is
// not a server id leads nowhere (the phone refuses those first).
export const takeCallRoute = () => {
  const call = callsSupported ? SplixCalls.takeCallOpen() : null;
  return isServerId(call?.groupId) ? ['GroupChat', { groupId: call.groupId }] : null;
};

/**
 * The app was opened while a call is ringing: put the call screen in front, so
 * there is always somewhere to answer it from.
 */
export const showRingingCall = () => {
  if (callsSupported && SplixCalls.getIncomingCall()) SplixCalls.showRingingCall().catch(() => {});
};

// Which group's call the person is in (null for none).
export const setActiveCall = (groupId) => {
  if (callsSupported) SplixCalls.setActiveCall(groupId ?? null);
};

// type: 'ringing' | 'stopped' | 'open' (iPhone also 'voipToken'). Returns the
// subscription (or a no-op one).
export const addCallListener = (listener) =>
  callsSupported ? SplixCalls.addListener('onCallEvent', listener) : { remove: () => {} };
