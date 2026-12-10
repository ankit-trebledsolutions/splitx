import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import DarkScreen from '../components/DarkScreen';
import { useAuth } from '../context/AuthContext';
import { deleteAccount } from '../api/auth.api';
import { sendSupportMessage } from '../api/support.api';
import { spacing, useStyles, useTheme } from '../theme';
import AppAlert from '../components/AppAlert';

// Profile → Delete account. Apple (5.1.1(v)) and Google Play both require that
// a person can start deleting their account from inside the app.
//
// The server deletes it at DELETE /users/me. A server from before that route
// answers 404/405: the request then goes to the team as a support message, to
// be done by hand within 30 days, which is what the website's deletion page
// promises. Either way the person is signed out on this phone.

const CONFIRM_WORD = 'DELETE';

const DELETED = [
  'Your profile, sign-in details and phone number',
  'Everything you kept as "Just me": personal expenses, budgets, tasks and reminders',
  'Messages, photos, voice notes and files you posted',
];
const KEPT = [
  'Shared expenses stay in your groups so everyone else’s balances stay right, shown as “Deleted user”',
  'Backups clear within 30 days; security logs within 90 days',
];

const DeleteAccountScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { user, logout, signOutDeleted } = useAuth();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = typed.trim().toUpperCase() === CONFIRM_WORD && !busy;

  // After a real deletion the token is dead, so sign out locally only.
  const done = (title, message, deleted) => {
    AppAlert.alert(title, message, [{ text: 'OK', onPress: () => (deleted ? signOutDeleted() : logout()) }]);
  };

  const submit = async () => {
    setBusy(true);
    try {
      await deleteAccount();
      done('Account deleted', 'Your Daizo account and its data have been deleted. Thank you for trying Daizo.', true);
    } catch (err) {
      if (err.status === 404 || err.status === 405) {
        // No deletion route on this server yet: hand it to the team.
        try {
          await sendSupportMessage({
            subject: 'Delete my account',
            message:
              `Please delete my Daizo account.\n\nName: ${user?.name ?? ''}\nEmail: ${user?.email ?? ''}\n` +
              `Phone: ${user?.phone ?? ''}\nUser id: ${user?._id ?? ''}\n\nRequested from the app (Profile → Delete account).`,
          });
          done(
            'Deletion requested',
            'We have your request and will delete your account and its data within 30 days. We will email you when it is done. You are now signed out on this phone.'
          );
        } catch (sendErr) {
          setBusy(false);
          AppAlert.alert('Could not send the request', sendErr.message || 'Check your connection and try again.');
        }
        return;
      }
      setBusy(false);
      if (err.status === 409) {
        AppAlert.alert(
          'Settle up first',
          err.message ||
            'You still owe or are owed money in a group. Settle those balances first so the other members’ totals stay right, then try again.'
        );
        return;
      }
      AppAlert.alert('Could not delete your account', err.message || 'Check your connection and try again.');
    }
  };

  return (
    <DarkScreen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
        <View style={styles.header}>
          <TouchableOpacity onPress={navigation.goBack} activeOpacity={0.7} hitSlop={styles.hitSlop} accessibilityLabel="Back">
            <Ionicons name="arrow-back" size={22} color={theme.text} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Delete account</Text>
        </View>

        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.warn}>
            <Ionicons name="warning-outline" size={22} color={theme.danger} />
            <Text style={styles.warnText}>
              This permanently deletes your Daizo account. It can’t be undone. Settle any open balances in your groups first.
            </Text>
          </View>

          <Text style={styles.label}>What is deleted</Text>
          <View style={styles.card}>
            {DELETED.map((line) => (
              <View key={line} style={styles.row}>
                <Ionicons name="trash-outline" size={16} color={theme.danger} style={styles.rowIcon} />
                <Text style={styles.rowText}>{line}</Text>
              </View>
            ))}
          </View>

          <Text style={styles.label}>What is kept</Text>
          <View style={styles.card}>
            {KEPT.map((line) => (
              <View key={line} style={styles.row}>
                <Ionicons name="time-outline" size={16} color={theme.textMuted} style={styles.rowIcon} />
                <Text style={styles.rowText}>{line}</Text>
              </View>
            ))}
          </View>

          <Text style={styles.label}>{`Type ${CONFIRM_WORD} to confirm`}</Text>
          <TextInput
            style={styles.input}
            value={typed}
            onChangeText={setTyped}
            placeholder={CONFIRM_WORD}
            placeholderTextColor={theme.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!busy}
            accessibilityLabel={`Type ${CONFIRM_WORD} to confirm`}
          />

          <TouchableOpacity
            style={[styles.button, !ready && styles.buttonOff]}
            onPress={submit}
            disabled={!ready}
            activeOpacity={0.85}
            accessibilityRole="button"
          >
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Delete my account</Text>}
          </TouchableOpacity>

          <TouchableOpacity onPress={navigation.goBack} style={styles.cancel} activeOpacity={0.7}>
            <Text style={styles.cancelText}>Keep my account</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </DarkScreen>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    hitSlop: { top: 10, bottom: 10, left: 10, right: 10 },
    header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
    headerTitle: { color: theme.text, fontSize: 20, fontWeight: '800' },
    content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
    warn: {
      flexDirection: 'row',
      gap: 12,
      alignItems: 'flex-start',
      padding: 16,
      borderRadius: 18,
      marginTop: spacing.md,
      backgroundColor: 'rgba(248,113,113,0.10)',
      borderWidth: 1,
      borderColor: 'rgba(248,113,113,0.35)',
    },
    warnText: { flex: 1, color: theme.text, fontSize: 14.5, lineHeight: 21 },
    label: { color: theme.text, fontSize: 14, fontWeight: '700', marginTop: spacing.lg, marginBottom: spacing.sm },
    card: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 6 },
    row: { flexDirection: 'row', gap: 10, paddingVertical: 9, alignItems: 'flex-start' },
    rowIcon: { marginTop: 2 },
    rowText: { flex: 1, color: theme.textSoft ?? theme.text, fontSize: 14, lineHeight: 20 },
    input: {
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 14,
      paddingHorizontal: 16,
      paddingVertical: 14,
      color: theme.text,
      fontSize: 16,
      fontWeight: '700',
      letterSpacing: 2,
    },
    button: { marginTop: spacing.lg, height: 54, borderRadius: 27, backgroundColor: theme.danger, alignItems: 'center', justifyContent: 'center' },
    buttonOff: { opacity: 0.4 },
    buttonText: { color: '#fff', fontSize: 16, fontWeight: '800' },
    cancel: { alignItems: 'center', paddingVertical: 16 },
    cancelText: { color: theme.textMuted, fontSize: 15, fontWeight: '700' },
  });

export default DeleteAccountScreen;
