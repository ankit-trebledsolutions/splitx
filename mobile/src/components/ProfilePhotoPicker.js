import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import Avatar from './Avatar';
import AppAlert from './AppAlert';
import ImageViewer from './ImageViewer';
import { useAuth } from '../context/AuthContext';
import { ensureCamera, PICK_COMPATIBLE } from '../utils/mediaAccess';
import { absoluteUrl } from '../utils/attachments';
import { useTheme } from '../theme';

/**
 * Your own profile photo with a camera badge (Dec 2026). A tap offers: take a
 * photo, choose one, see it full screen, or remove it. The phone crops it
 * square first; the server shrinks it and drops the camera data. Members of
 * your groups see it beside your messages, in Group info and on your profile.
 *
 * Used on Profile, Edit Profile and the Complete Profile step after sign-up
 * (where it is optional). `name` is shown as initials when there is no photo.
 * `caption` adds a tappable line under it ("Change Profile Photo") that opens
 * the same choices.
 */
const ProfilePhotoPicker = ({ name, size = 96, style, caption, captionStyle }) => {
  const theme = useTheme();
  const { user, setProfilePhoto } = useAuth();
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState(false);
  const photo = user?.avatar ?? null;

  const save = async (file) => {
    setSaving(true);
    try {
      await setProfilePhoto(file);
    } catch (err) {
      AppAlert.alert(file ? 'Could not save your photo' : 'Could not remove your photo', err.message);
    } finally {
      setSaving(false);
    }
  };

  const pick = async (camera) => {
    if (camera && !(await ensureCamera('take your profile photo'))) return;
    const options = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 };
    const result = camera
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({ ...PICK_COMPATIBLE, ...options });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    await save({
      uri: asset.uri,
      name: asset.fileName ?? `profile-${Date.now()}.jpg`,
      type: asset.mimeType ?? 'image/jpeg',
    });
  };

  const choose = () => {
    if (saving) return;
    const buttons = [
      { text: 'Take photo', onPress: () => pick(true) },
      { text: 'Choose from gallery', onPress: () => pick(false) },
    ];
    if (photo) {
      buttons.unshift({ text: 'View photo', onPress: () => setViewing(true) });
      buttons.push({ text: 'Remove photo', style: 'destructive', onPress: () => save(null) });
    }
    buttons.push({ text: 'Cancel', style: 'cancel' });
    AppAlert.alert('Profile photo', 'People in your groups can see it.', buttons);
  };

  const badge = Math.max(20, Math.round(size * 0.3));
  return (
    <View style={[styles.wrap, style]}>
      {/* Exactly the photo's size, so the badge sits on its edge however wide
          the caption under it is (a longer "Change Profile Photo" used to push
          the badge off to the side). */}
      <TouchableOpacity
        style={{ width: size, height: size }}
        onPress={choose}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={photo ? 'Change profile photo' : 'Add profile photo'}
      >
        <Avatar name={name} uri={photo} size={size} />
        {saving ? (
          <View style={[StyleSheet.absoluteFill, styles.busy, { borderRadius: size / 2 }]}>
            <ActivityIndicator color="#FFFFFF" />
          </View>
        ) : null}
        <View
          style={[
            styles.badge,
            { width: badge, height: badge, borderRadius: badge / 2, backgroundColor: theme.accentGreen, borderColor: theme.background },
          ]}
        >
          <Ionicons name="camera" size={Math.round(badge * 0.52)} color="#04121C" />
        </View>
      </TouchableOpacity>
      {caption ? (
        <TouchableOpacity onPress={choose} activeOpacity={0.7}>
          <Text style={captionStyle}>{typeof caption === 'function' ? caption(Boolean(photo)) : caption}</Text>
        </TouchableOpacity>
      ) : null}
      <ImageViewer
        image={viewing && photo ? { uri: absoluteUrl(photo), title: name } : null}
        onClose={() => setViewing(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  busy: { backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
});

export default ProfilePhotoPicker;
