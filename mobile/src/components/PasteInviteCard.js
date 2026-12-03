import React, { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import AppAlert from './AppAlert';
import { inviteCodeFromUrl } from '../invites/inviteLinks';
import { radius, spacing, useStyles, useTheme } from '../theme';

/**
 * For someone with no groups yet, usually a person who just installed the app
 * from a friend's invite: the App Store drops the link, so this lets them
 * paste it (or a bare code) and land straight on that group's Join screen.
 *
 * The clipboard is only read when they tap (on iPhone that shows the system's
 * "Allow Paste" prompt). Until then it only asks whether a link is on the
 * clipboard, which needs no prompt, to light the card up.
 */
export const codeFromText = (text) => {
  const value = String(text ?? '').trim();
  const fromLink = inviteCodeFromUrl(value);
  if (fromLink) return fromLink;
  return /^[A-Za-z0-9]{6,12}$/.test(value) ? value.toUpperCase() : null;
};

const PasteInviteCard = ({ style }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const navigation = useNavigation();
  const [hasLink, setHasLink] = useState(false);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      Clipboard.hasUrlAsync()
        .then((yes) => active && setHasLink(Boolean(yes)))
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [])
  );

  const paste = async () => {
    setBusy(true);
    try {
      const code = codeFromText(await Clipboard.getStringAsync());
      if (code) {
        navigation.navigate('JoinGroup', { code });
        return;
      }
      AppAlert.alert(
        'No invite link copied',
        'Open the invite your friend sent, copy the link, then tap Paste again. Or type the code yourself.',
        [
          { text: 'Type the code', onPress: () => navigation.navigate('GroupAction') },
          { text: 'OK', style: 'cancel' },
        ]
      );
    } catch {
      navigation.navigate('GroupAction');
    } finally {
      setBusy(false);
    }
  };

  return (
    <TouchableOpacity
      style={[styles.card, hasLink && styles.cardLit, style]}
      activeOpacity={0.85}
      onPress={paste}
      accessibilityRole="button"
      accessibilityLabel="Paste an invite link to join a group"
    >
      <View style={styles.icon}>
        <Ionicons name="link" size={22} color={theme.accentGreen} />
      </View>
      <View style={styles.body}>
        <Text style={styles.title}>Got an invite from a friend?</Text>
        <Text style={styles.text}>
          {hasLink ? 'You have a link copied. Tap to join their group.' : 'Copy the link they sent you and paste it here.'}
        </Text>
      </View>
      <View style={styles.button}>
        {busy ? <ActivityIndicator size="small" color="#04121C" /> : <Text style={styles.buttonText}>Paste</Text>}
      </View>
    </TouchableOpacity>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.border,
    },
    cardLit: { borderColor: theme.accentGreen, backgroundColor: `${theme.accentGreen}14` },
    icon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: `${theme.accentGreen}1F`,
    },
    body: { flex: 1 },
    title: { color: theme.text, fontSize: 15, fontWeight: '800' },
    text: { color: theme.textMuted, fontSize: 13, lineHeight: 18, marginTop: 2 },
    button: {
      minWidth: 64,
      height: 34,
      paddingHorizontal: 14,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.accentGreen,
    },
    buttonText: { color: '#04121C', fontWeight: '800', fontSize: 13 },
  });

export default PasteInviteCard;
