import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import DarkScreen from '../components/DarkScreen';
import Avatar, { avatarColor } from '../components/Avatar';
import { fetchGroups, removeMember, setMemberAdmin } from '../api/groups.api';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { presenceFrom } from '../utils/presence';
import { useGroupPresence } from '../hooks/useGroupPresence';
import { initials } from '../utils/format';
import AppAlert from '../components/AppAlert';
import ImageViewer from '../components/ImageViewer';
import { absoluteUrl } from '../utils/attachments';

// Profile page for another member (never opened for yourself): from Group
// info, from a photo or name in a group chat, or from a one-to-one chat's
// header (then without a group: fromDirectChat).
const MemberProfileScreen = ({ route, navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  // isAdmin: the person being viewed is the admin. viewerIsAdmin: we are.
  const { member, groupId = null, isAdmin: wasAdmin, viewerIsAdmin, fromDirectChat = false } = route.params;
  // Their photo full screen, like WhatsApp.
  const [viewingPhoto, setViewingPhoto] = useState(false);
  const photo = absoluteUrl(member.avatar);
  // Admins can make other members admins too (and take it back), like WhatsApp.
  const [isAdmin, setIsAdmin] = useState(Boolean(wasAdmin));
  const [changingRole, setChangingRole] = useState(false);

  const [commonGroups, setCommonGroups] = useState(null);
  const [removing, setRemoving] = useState(false);
  const onlineIds = useGroupPresence(groupId);
  const presence = presenceFrom(onlineIds.has(member._id), member.lastSeenAt);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const groups = await fetchGroups();
          if (!active) return;
          setCommonGroups(
            groups.filter(
              (g) =>
                g._id !== groupId &&
                g.members?.some((m) => (m?._id ?? m) === member._id)
            )
          );
        } catch {
          if (active) setCommonGroups([]);
        }
      })();
      return () => {
        active = false;
      };
    }, [groupId, member._id])
  );

  const doRemove = async () => {
    setRemoving(true);
    try {
      await removeMember(groupId, member._id);
      navigation.goBack();
    } catch (err) {
      AppAlert.alert('Could not remove member', err.message);
    } finally {
      setRemoving(false);
    }
  };

  const changeRole = async (makeAdmin) => {
    setChangingRole(true);
    try {
      await setMemberAdmin(groupId, member._id, makeAdmin);
      setIsAdmin(makeAdmin);
    } catch (err) {
      AppAlert.alert(
        makeAdmin ? 'Could not make admin' : 'Could not dismiss as admin',
        err.status === 404
          ? 'More than one admin per group is almost ready. It will work as soon as the server update is live.'
          : err.message
      );
    } finally {
      setChangingRole(false);
    }
  };

  const confirmRole = () =>
    isAdmin
      ? AppAlert.alert('Dismiss as admin?', `${member.name} will stay in the group as a member.`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Dismiss', style: 'destructive', onPress: () => changeRole(false) },
        ])
      : AppAlert.alert(
          'Make group admin?',
          `${member.name} will be able to edit the group, add and remove members, and make other admins.`,
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Make admin', onPress: () => changeRole(true) },
          ]
        );

  const confirmRemove = () =>
    AppAlert.alert('Remove from group?', `${member.name} will lose access to this group and its chat.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: doRemove },
    ]);

  return (
    <DarkScreen>
      <View style={styles.header}>
        <TouchableOpacity style={styles.headerIcon} onPress={navigation.goBack} activeOpacity={0.7}>
          <Ionicons name="chevron-back" size={18} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Profile</Text>
        {/* Keeps the title centred. */}
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <TouchableOpacity
            style={styles.avatarRing}
            activeOpacity={0.8}
            onPress={() => setViewingPhoto(true)}
            disabled={!photo}
            accessibilityLabel={photo ? `See ${member.name}'s photo` : undefined}
          >
            <Avatar name={member.name} uri={member?.avatar} size={92} solid />
          </TouchableOpacity>
          <View style={styles.nameRow}>
            <Text style={styles.name}>{member.name}</Text>
            {isAdmin && (
              <View style={styles.adminBadge}>
                <Text style={styles.adminBadgeText}>Admin</Text>
              </View>
            )}
          </View>
          <View style={styles.presenceRow}>
            <View
              style={[
                styles.presenceDot,
                { backgroundColor: presence.online ? '#22C55E' : theme.textMuted },
              ]}
            />
            <Text
              style={[
                styles.presenceText,
                { color: presence.online ? theme.success : theme.textMuted },
              ]}
            >
              {presence.label}
            </Text>
          </View>
        </View>

        {/* No phone or email here: members of a group (a 20 person tour, say)
            talk and call inside Daizo without anyone's number being shared. */}

        {!fromDirectChat && (
          <TouchableOpacity
            style={styles.messageButton}
            activeOpacity={0.8}
            onPress={() => navigation.navigate('DirectChat', { peer: member })}
            accessibilityRole="button"
            accessibilityLabel={`Message ${member.name}`}
          >
            <Ionicons name="chatbubble-ellipses-outline" size={22} color={theme.accentGreen} />
            <Text style={styles.messageButtonText}>Message</Text>
          </TouchableOpacity>
        )}

        {viewerIsAdmin && (
          <TouchableOpacity
            style={styles.roleButton}
            activeOpacity={0.8}
            onPress={confirmRole}
            disabled={changingRole}
          >
            {changingRole ? (
              <ActivityIndicator color={theme.accentGreen} size="small" />
            ) : (
              <>
                <Ionicons name={isAdmin ? 'shield-outline' : 'shield-checkmark-outline'} size={17} color={theme.accentGreen} />
                <Text style={styles.roleButtonText}>{isAdmin ? 'Dismiss as Admin' : 'Make Group Admin'}</Text>
              </>
            )}
          </TouchableOpacity>
        )}

        {viewerIsAdmin && (
          <TouchableOpacity
            style={styles.removeButton}
            activeOpacity={0.8}
            onPress={confirmRemove}
            disabled={removing}
          >
            {removing ? (
              <ActivityIndicator color="#F97362" size="small" />
            ) : (
              <Text style={styles.removeButtonText}>Remove from Group</Text>
            )}
          </TouchableOpacity>
        )}

        <Text style={[styles.sectionLabel, styles.groupsLabel]}>GROUPS IN COMMON</Text>
        {commonGroups === null ? (
          <View style={styles.card}>
            <ActivityIndicator color={theme.accentGreen} style={styles.groupsLoading} />
          </View>
        ) : commonGroups.length ? (
          <View style={styles.card}>
            {commonGroups.map((g, index) => (
              <TouchableOpacity
                key={g._id}
                style={[styles.groupRow, index > 0 && styles.groupRowBorder]}
                activeOpacity={0.7}
                onPress={() => navigation.navigate('GroupChat', { groupId: g._id })}
              >
                <View style={[styles.groupTile, { backgroundColor: avatarColor(g.name) }]}>
                  <Text style={styles.groupTileText}>{initials(g.name)}</Text>
                </View>
                <View style={styles.groupBody}>
                  <Text style={styles.groupName} numberOfLines={1}>
                    {g.name}
                  </Text>
                  <Text style={styles.groupMeta}>
                    {g.members?.length ?? 0} Member{(g.members?.length ?? 0) === 1 ? '' : 's'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
              </TouchableOpacity>
            ))}
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.empty}>No other groups in common.</Text>
          </View>
        )}
      </ScrollView>

      <ImageViewer
        image={viewingPhoto && photo ? { uri: photo, title: member.name } : null}
        onClose={() => setViewingPhoto(false)}
      />
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  headerSpacer: { width: 36, height: 36 },
  headerIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { color: theme.text, fontSize: 17, fontWeight: '800' },

  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },

  hero: { alignItems: 'center', marginTop: spacing.sm, marginBottom: spacing.lg },
  avatarRing: {
    padding: 3,
    borderRadius: 52,
    borderWidth: 2,
    borderColor: theme.accentGreen,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  name: { color: theme.text, fontSize: 24, fontWeight: '800' },
  adminBadge: {
    backgroundColor: 'rgba(0,196,208,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(0,196,208,0.35)',
    borderRadius: 12,
    paddingHorizontal: spacing.sm + 4,
    paddingVertical: 3,
  },
  adminBadgeText: { color: theme.accentGreen, fontSize: 11, fontWeight: '700' },
  presenceRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  presenceDot: { width: 8, height: 8, borderRadius: 4 },
  presenceText: { fontSize: 12, fontWeight: '600' },

  sectionLabel: {
    color: theme.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.9,
    marginBottom: spacing.sm,
  },
  groupsLabel: { marginTop: spacing.lg },

  card: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg + 4,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm + 4,
  },
  contactRowBorder: { borderTopWidth: 1, borderTopColor: theme.border },
  contactIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: theme.overlayFaint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactBody: { flex: 1, marginLeft: spacing.sm + 4 },
  contactLabel: { color: theme.textMuted, fontSize: 11 },
  contactValue: { color: theme.text, fontSize: 14, fontWeight: '600', marginTop: 2 },

  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm + 4,
  },
  groupRowBorder: { borderTopWidth: 1, borderTopColor: theme.border },
  groupTile: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupTileText: { color: '#0B1116', fontSize: 13, fontWeight: '800' },
  groupBody: { flex: 1, marginLeft: spacing.sm + 4 },
  groupName: { color: theme.text, fontSize: 14, fontWeight: '700' },
  groupMeta: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
  groupsLoading: { paddingVertical: spacing.md },
  empty: { color: theme.textMuted, fontSize: 12, paddingVertical: spacing.md },

  roleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'rgba(0,196,208,0.35)',
  },
  roleButtonText: { color: theme.accentGreen, fontSize: 15, fontWeight: '700' },
  messageButton: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minWidth: 96,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    marginBottom: spacing.sm,
  },
  messageButtonText: { color: theme.text, fontSize: 13, fontWeight: '700' },
  removeButton: {
    backgroundColor: 'rgba(249,115,98,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(249,115,98,0.35)',
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    marginTop: spacing.sm + 4,
  },
  removeButtonText: { color: theme.coral, fontSize: 15, fontWeight: '700' },
});

export default MemberProfileScreen;
