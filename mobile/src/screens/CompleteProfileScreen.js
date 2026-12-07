import React, { useEffect, useState } from 'react';
import { Text, View, ActivityIndicator, StyleSheet } from 'react-native';
import { useAuth } from '../context/AuthContext';
import AuthLayout from '../components/AuthLayout';
import TextField from '../components/TextField';
import GradientButton from '../components/GradientButton';
import AuthFooter from '../components/AuthFooter';
import AppAlert from '../components/AppAlert';
import {
  BIO_MAX,
  normalizeUsername,
  usernameError,
  phoneError,
  nameError,
  bioError,
} from '../utils/profileValidation';
import { spacing, useStyles } from '../theme';

/**
 * The first screen after sign-up (email, Google, Apple or phone number). RootNavigator shows it in
 * place of the app while the server says profileComplete is false, i.e. until
 * the person has a username and a phone number. Bio is optional.
 *
 * Whatever is already known (name from the form or Google, phone typed at
 * sign-up) is filled in, so most people only need to pick a username.
 */
// A username made from the person's name or email, with digits so it is
// unlikely to be taken: "Riya Shah" -> "riyashah4821". Editable in Edit Profile.
const autoUsername = (user) => {
  const fromName = (user?.name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const fromEmail = (user?.email ?? '').split('@')[0].toLowerCase().replace(/[^a-z0-9._]/g, '');
  const base = (fromName || fromEmail || 'daizo').slice(0, 14).padEnd(3, '0');
  return `${base}${Math.floor(1000 + Math.random() * 9000)}`;
};

const CompleteProfileScreen = () => {
  const styles = useStyles(makeStyles);
  const { user, updateProfile, logout } = useAuth();
  // An account just made by phone number has no name yet (the server gives it
  // a stand-in and sets needsName): the person fills in the form themselves,
  // starting from an empty name box, instead of the automatic save below.
  const askName = Boolean(user?.needsName);
  const [form, setForm] = useState({
    name: askName ? '' : user?.name ?? '',
    username: user?.username ?? '',
    phone: user?.phone ?? '',
    bio: user?.bio ?? '',
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  // Sign-up no longer stops here: a username is picked for the person and
  // saved straight away (RootNavigator then opens the app). The form below is
  // only the fallback when that save fails.
  const [autoSaving, setAutoSaving] = useState(!user?.username && !askName);

  useEffect(() => {
    if (user?.username || askName) return undefined;
    let cancelled = false;
    (async () => {
      for (let attempt = 0; attempt < 3 && !cancelled; attempt += 1) {
        try {
          await updateProfile({
            name: (user?.name ?? '').trim() || undefined,
            username: autoUsername(user),
            ...(user?.phone ? { phone: user.phone } : {}),
          });
          return;
        } catch (err) {
          if (err.status !== 409) break; // taken: try other digits
        }
      }
      if (!cancelled) setAutoSaving(false);
    })();
    return () => {
      cancelled = true;
    };
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setField = (key) => (value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const submit = async () => {
    const next = {
      name: nameError(form.name),
      username: usernameError(form.username),
      phone: phoneError(form.phone),
      bio: bioError(form.bio),
    };
    if (Object.values(next).some(Boolean)) {
      setErrors(next);
      return;
    }
    setSaving(true);
    try {
      // On success RootNavigator swaps this screen for the app by itself.
      await updateProfile({
        name: form.name.trim(),
        username: normalizeUsername(form.username),
        phone: form.phone.trim(),
        bio: form.bio.trim(),
      });
    } catch (err) {
      if (err.status === 409) setErrors({ username: err.message });
      else AppAlert.alert('Could not save profile', err.message);
    } finally {
      setSaving(false);
    }
  };

  if (autoSaving) {
    return (
      <View style={styles.autoWrap}>
        <ActivityIndicator size="large" />
        <Text style={styles.autoText}>Setting up your account…</Text>
      </View>
    );
  }

  return (
    <AuthLayout
      title="Complete your profile"
      subtitle="Tell your friends who you are. You can change this later in your profile."
    >
      <TextField
        label="Full Name"
        value={form.name}
        onChangeText={setField('name')}
        placeholder="Your name"
        autoComplete="name"
        error={errors.name}
      />
      <TextField
        label="Username"
        value={form.username}
        onChangeText={setField('username')}
        placeholder="janedoe"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        maxLength={21}
        error={errors.username}
      />
      <TextField
        label="Phone Number"
        value={form.phone}
        onChangeText={setField('phone')}
        placeholder="+91 "
        keyboardType="phone-pad"
        autoComplete="tel"
        maxLength={20}
        error={errors.phone}
      />
      <TextField
        label="Bio (optional)"
        value={form.bio}
        onChangeText={setField('bio')}
        placeholder="Tell your friends a little about yourself"
        multiline
        maxLength={BIO_MAX}
        textAlignVertical="top"
        inputStyle={styles.bioInput}
        error={errors.bio}
        style={styles.bioField}
      />
      <Text style={styles.counter}>
        {form.bio.length}/{BIO_MAX}
      </Text>

      <GradientButton
        title="Continue"
        onPress={submit}
        loading={saving}
        style={styles.button}
      />

      <AuthFooter text="Not you?" linkText="Log Out" onPress={logout} />
    </AuthLayout>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  autoWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.background },
  autoText: { color: theme.textMuted, fontSize: 14, marginTop: spacing.md },
  bioField: { marginBottom: spacing.xs },
  bioInput: { height: 110, paddingTop: spacing.md },
  counter: {
    color: theme.textMuted,
    fontSize: 12,
    textAlign: 'right',
    marginBottom: spacing.md,
  },
  button: { marginTop: spacing.sm },
});

export default CompleteProfileScreen;
