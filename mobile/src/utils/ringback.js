import { Platform } from 'react-native';
import { createAudioPlayer } from 'expo-audio';
import { SplixRingback } from '../../modules/splix-alarm';

/**
 * The "ring ring" the caller hears while the group is being rung, so they know
 * the call is going through (Dec 2026). Started by ActiveCallProvider when this
 * phone starts a call; stopped when someone answers, when the call ends, and
 * when the other phones stop ringing.
 *
 * Android: made by the app's own module as an in-call tone (Ringback.kt). It
 * plays where the call's sound does, at call volume, and takes no audio focus,
 * so the call is not disturbed.
 *
 * iOS: assets/sounds/ringback.wav, the same tone, played inside the call's own
 * audio session. keepAudioSessionActive: stopping the tone must never switch
 * the session off, or the call itself would go quiet.
 *
 * Either way a failure only means no tone: the call goes on.
 */
let player = null;
let on = false;

export const startRingback = () => {
  if (on) return;
  on = true;
  try {
    if (Platform.OS === 'android') {
      SplixRingback?.startRingback();
      return;
    }
    player = createAudioPlayer(require('../../assets/sounds/ringback.wav'), { keepAudioSessionActive: true });
    player.loop = true;
    player.play();
  } catch {
    on = false;
  }
};

export const stopRingback = () => {
  if (!on) return;
  on = false;
  try {
    if (Platform.OS === 'android') {
      SplixRingback?.stopRingback();
      return;
    }
    const playing = player;
    player = null;
    playing?.pause();
    playing?.remove();
  } catch {
    /* already gone */
  }
};
