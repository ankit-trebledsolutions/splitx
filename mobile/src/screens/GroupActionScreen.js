import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AuthLayout from '../components/AuthLayout';
import TextField from '../components/TextField';
import GradientButton from '../components/GradientButton';
import * as Clipboard from 'expo-clipboard';
import { codeFromText } from '../components/PasteInviteCard';
import { radius, spacing, useStyles, useTheme } from '../theme';

// Entry point of the group flow: create a brand new group, or join an
// existing one with an invite link or code (pasted or typed).
const GroupActionScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [invite, setInvite] = useState('');
  const [error, setError] = useState('');

  // A pasted link ("https://.../join/A1B2C3D4") or the code on its own. The
  // Join screen shows the group and who's in it, then joins and opens it.
  const handleJoin = () => {
    const code = codeFromText(invite);
    if (!code) {
      setError('Paste the invite link, or type the code from the invite message');
      return;
    }
    setError('');
    navigation.navigate('JoinGroup', { code });
  };

  const paste = async () => {
    try {
      const text = (await Clipboard.getStringAsync())?.trim();
      if (!text) {
        setError('Nothing copied yet. Copy the invite link from the message first.');
        return;
      }
      setInvite(text);
      const code = codeFromText(text);
      if (code) {
        setError('');
        navigation.navigate('JoinGroup', { code });
      } else {
        setError("That doesn't look like an invite link or code");
      }
    } catch {
      setError('Could not read what you copied. Type the code instead.');
    }
  };

  return (
    <AuthLayout
      title="Groups"
      subtitle="Create or join a group to split expenses"
      onBack={navigation.canGoBack() ? navigation.goBack : undefined}
    >
      <TouchableOpacity
        style={styles.createCard}
        activeOpacity={0.8}
        onPress={() => navigation.navigate('CreateGroup')}
      >
        <View style={styles.plusCircle}>
          <Ionicons name="add" size={26} color={theme.text} />
        </View>
        <Text style={styles.createText}>Create New group</Text>
      </TouchableOpacity>

      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>or</Text>
        <View style={styles.dividerLine} />
      </View>

      <Text style={styles.sectionTitle}>Join A Group</Text>

      <TextField
        value={invite}
        onChangeText={(text) => {
          setInvite(text);
          if (error) setError('');
        }}
        placeholder="Invite link or code"
        autoCapitalize="characters"
        autoCorrect={false}
        error={error || undefined}
        style={styles.inviteField}
      />

      <TouchableOpacity style={styles.pasteButton} activeOpacity={0.8} onPress={paste}>
        <Ionicons name="clipboard-outline" size={16} color={theme.accentGreen} />
        <Text style={styles.pasteText}>Paste invite link</Text>
      </TouchableOpacity>

      <Text style={styles.helper}>
        Copy the link your friend sent you and tap Paste, or type the code from their message.
      </Text>

      <View style={styles.spacer} />

      <GradientButton
        title="Join Group"
        onPress={handleJoin}
        style={styles.joinButton}
      />
    </AuthLayout>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  createCard: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.border,
    backgroundColor: theme.surface,
    borderRadius: radius.lg + 4,
    paddingVertical: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.overlayFaint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  createText: { color: theme.text, fontSize: 15, fontWeight: '600' },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginVertical: spacing.lg,
  },
  dividerLine: { flex: 1, height: 1, backgroundColor: theme.border },
  dividerText: { color: theme.textMuted, fontSize: 13 },
  sectionTitle: {
    color: theme.text,
    fontSize: 15,
    fontWeight: '600',
    marginBottom: spacing.sm,
  },
  inviteField: { marginBottom: spacing.sm },
  pasteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.accentGreen,
    marginBottom: spacing.sm,
  },
  pasteText: { color: theme.accentGreen, fontSize: 13, fontWeight: '800' },
  helper: { color: theme.textMuted, fontSize: 12, lineHeight: 18 },
  spacer: { flex: 1, minHeight: spacing.xl },
  joinButton: { marginBottom: spacing.md },
});

export default GroupActionScreen;
