import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  useAudioRecorder,
  useAudioRecorderState,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { File } from 'expo-file-system';
import AppAlert from './AppAlert';
import { transcribe } from '../api/assistant.api';
import { useStyles, useTheme } from '../theme';

const MAX_MS = 120000;
const MIN_MS = 800;

const discard = (uri) => {
  try {
    if (uri) new File(uri).delete();
  } catch {
    // Already gone.
  }
};

const clockOf = (ms) => {
  const s = Math.floor((ms ?? 0) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * A mic that turns speech into text for a text box. Tap to record, tap again
 * to stop (or it stops at 2 minutes); the words come back through onText.
 * onState('idle' | 'recording' | 'working', ms) lets the box show "Listening".
 */
const VoiceNoteButton = ({ onText, onState }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recState = useAudioRecorderState(recorder, 250);
  const [state, setState] = useState('idle');
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      try {
        if (recorder.isRecording) recorder.stop();
      } catch {
        // Already stopped.
      }
      setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    onState?.(state, recState.durationMillis ?? 0);
    if (state === 'recording' && (recState.durationMillis ?? 0) >= MAX_MS) stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, recState.durationMillis]);

  const start = async () => {
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        AppAlert.alert(
          'Microphone is off',
          'Allow the microphone for Daizo in Settings to speak instead of typing.',
          permission.canAskAgain
            ? [{ text: 'OK' }]
            : [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Open Settings', onPress: () => Linking.openSettings() },
              ]
        );
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      if (alive.current) setState('recording');
    } catch (err) {
      AppAlert.alert('Could not start the mic', err.message || 'Try again.');
    }
  };

  const stop = async () => {
    const length = recState.durationMillis ?? 0;
    let uri = null;
    try {
      await recorder.stop();
      uri = recorder.uri;
    } catch {
      // Nothing recorded.
    }
    setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    if (!uri || length < MIN_MS) {
      discard(uri);
      if (alive.current) setState('idle');
      return;
    }
    if (alive.current) setState('working');
    try {
      const text = await transcribe({ uri, name: `note-${Date.now()}.m4a`, type: 'audio/m4a' });
      if (alive.current && text.trim()) onText(text.trim());
      else if (alive.current) AppAlert.alert("Didn't catch that", 'Tap the mic and try again.');
    } catch (err) {
      if (alive.current) AppAlert.alert('Could not turn that into text', err.message || 'Try again, or type it instead.');
    } finally {
      discard(uri);
      if (alive.current) setState('idle');
    }
  };

  const recording = state === 'recording';
  return (
    <TouchableOpacity
      onPress={recording ? stop : state === 'idle' ? start : undefined}
      activeOpacity={0.8}
      style={[styles.mic, recording && { backgroundColor: theme.danger }]}
      accessibilityLabel={recording ? 'Stop recording' : 'Speak instead of typing'}
    >
      {state === 'working' ? (
        <ActivityIndicator size="small" color="#04121C" />
      ) : (
        <Ionicons name={recording ? 'stop' : 'mic'} size={18} color={recording ? '#fff' : '#04121C'} />
      )}
    </TouchableOpacity>
  );
};

export const recordingLabel = (ms) => `Listening ${clockOf(ms)}`;

const makeStyles = (theme) =>
  StyleSheet.create({
    mic: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: theme.accentGreen,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });

export default VoiceNoteButton;
