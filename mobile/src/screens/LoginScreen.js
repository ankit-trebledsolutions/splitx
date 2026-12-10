import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet, Platform } from 'react-native';
import { GOOGLE_SIGNIN_READY_IOS, COMING_SOON_TITLE, GOOGLE_COMING_SOON, APPLE_COMING_SOON } from '../config/google';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import AuthLayout from '../components/AuthLayout';
import TextField from '../components/TextField';
import GradientButton from '../components/GradientButton';
import AuthFooter from '../components/AuthFooter';
import InviteNotice from '../components/InviteNotice';
import GoogleIcon from '../assets/google.svg';
import { radius, spacing, useStyles, useTheme } from '../theme';
import AppAlert from '../components/AppAlert';
import { ACCOUNT_SUSPENDED } from '../api/client';
import { PHONE_LOGIN_READY } from '../config/phoneLogin';

const LoginScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { login, loginWithGoogle, loginWithApple, suspendedNotice, clearSuspendedNotice } = useAuth();
  const [appleLoading, setAppleLoading] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  // Arriving here because an administrator blocked the account, rather than by
  // signing out. Without this they would simply find themselves back at the
  // sign-in screen with no idea why.
  useEffect(() => {
    if (!suspendedNotice) return;
    AppAlert.alert('Account blocked', suspendedNotice);
    clearSuspendedNotice();
  }, [suspendedNotice, clearSuspendedNotice]);

  const handleLogin = async () => {
    if (!email.trim() || !password) {
      AppAlert.alert('Missing details', 'Please enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      // Right password, but they never entered their sign-up code. The server
      // has emailed a fresh one; pick up where they left off.
      if (err.code === 'EMAIL_NOT_VERIFIED') {
        navigation.navigate('EnterOtp', {
          email: err.details.email,
          purpose: 'verify-email',
          retryAfter: err.details.retryAfter,
          devOtp: err.details.devOtp,
        });
        return;
      }
      // The interceptor has already raised this one and sent us here with a
      // notice, so a second "Login failed" alert on top would just be noise.
      if (err.code === ACCOUNT_SUSPENDED) return;
      // Never signed up, or the account was deleted: offer sign-up with the
      // email already filled in.
      if (err.code === 'NO_ACCOUNT') {
        const typed = err.details?.email || email.trim();
        AppAlert.alert('No account found', `There's no Daizo account for ${typed}. Would you like to create one?`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Sign up', onPress: () => navigation.navigate('Register', { email: typed }) },
        ]);
        return;
      }
      AppAlert.alert('Login failed', err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    if (Platform.OS === 'ios' && !GOOGLE_SIGNIN_READY_IOS) {
      AppAlert.alert(COMING_SOON_TITLE, GOOGLE_COMING_SOON);
      return;
    }
    setGoogleLoading(true);
    try {
      await loginWithGoogle({ intent: 'login' });
    } catch (err) {
      // Closing the account picker isn't an error worth an alert.
      if (err.code === ACCOUNT_SUSPENDED) return; // Announced by the notice above.
      // This Google account has no Daizo account (never made, or deleted by
      // an administrator): nothing is created until they say so.
      if (err.code === 'NO_ACCOUNT' && err.createAccount) {
        askToCreateWithGoogle(err);
        return;
      }
      if (!err.cancelled) AppAlert.alert('Google sign-in failed', err.message);
    } finally {
      setGoogleLoading(false);
    }
  };

  // Sign in with Apple: iPhone only. Android keeps the old notice.
  const handleApple = async () => {
    if (Platform.OS !== 'ios') {
      AppAlert.alert(COMING_SOON_TITLE, APPLE_COMING_SOON);
      return;
    }
    setAppleLoading(true);
    try {
      await loginWithApple();
    } catch (err) {
      if (err.code === ACCOUNT_SUSPENDED) return;
      if (!err.cancelled) AppAlert.alert('Apple sign-in failed', err.message);
    } finally {
      setAppleLoading(false);
    }
  };

  const askToCreateWithGoogle = (err) => {
    const who = err.details?.email || 'this Google account';
    AppAlert.alert(
      'No account found',
      `There's no Daizo account for ${who}. Create one with this Google account? ` +
        'By continuing you agree to the Terms of Service and Privacy Policy.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Create account',
          onPress: async () => {
            setGoogleLoading(true);
            try {
              await err.createAccount();
            } catch (failed) {
              if (failed.code !== ACCOUNT_SUSPENDED) AppAlert.alert('Google sign-up failed', failed.message);
            } finally {
              setGoogleLoading(false);
            }
          },
        },
      ]
    );
  };

  const busy = loading || googleLoading || appleLoading;

  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to access your Daizo account">
      <InviteNotice action="Sign in" />
      <TextField
        label="Email"
        value={email}
        onChangeText={setEmail}
        placeholder="name@email.com"
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
      />
      <TextField
        label="Password"
        value={password}
        onChangeText={setPassword}
        placeholder="••••••••"
        secure
      />

      <TouchableOpacity
        style={styles.forgotWrap}
        onPress={() => navigation.navigate('ForgotPassword')}
      >
        <Text style={styles.forgotText}>Forgot Password?</Text>
      </TouchableOpacity>

      <GradientButton title="Log In" onPress={handleLogin} loading={loading} style={styles.loginBtn} />

      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>or continue with</Text>
        <View style={styles.dividerLine} />
      </View>

      <View style={styles.socialRow}>
        <TouchableOpacity
          style={[styles.socialButton, busy && styles.socialDisabled]}
          onPress={handleGoogle}
          disabled={busy}
          activeOpacity={0.8}
        >
          {googleLoading ? (
            <ActivityIndicator color={theme.text} />
          ) : (
            <>
              <GoogleIcon width={20} height={20} />
              <Text style={styles.socialText}>Google</Text>
            </>
          )}
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.socialButton, busy && styles.socialDisabled]}
          onPress={handleApple}
          disabled={busy}
          activeOpacity={0.8}
        >
          {appleLoading ? (
            <ActivityIndicator color={theme.text} />
          ) : (
            <>
              <Ionicons name="logo-apple" size={22} color={theme.text} />
              <Text style={styles.socialText}>Apple</Text>
            </>
          )}
        </TouchableOpacity>
        {PHONE_LOGIN_READY && (
          <TouchableOpacity
            style={[styles.socialButton, busy && styles.socialDisabled]}
            onPress={() => navigation.navigate('PhoneLogin')}
            disabled={busy}
            activeOpacity={0.8}
          >
            <Ionicons name="call-outline" size={20} color={theme.text} />
            <Text style={styles.socialText}>Phone</Text>
          </TouchableOpacity>
        )}
      </View>

      <AuthFooter
        text="Don't have an account?"
        linkText="Sign Up"
        onPress={() => navigation.navigate('Register')}
      />
    </AuthLayout>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  forgotWrap: { alignSelf: 'flex-end', marginBottom: spacing.lg },
  forgotText: { color: theme.textMuted, fontSize: 14, fontWeight: '600' },
  // Small fixed gaps: on shorter phones (iPhone 13 and smaller) Sign Up has to
  // fit on screen without scrolling. The footer's own marginTop: 'auto' pushes
  // it to the bottom on taller phones.
  loginBtn: { marginTop: spacing.xs },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: spacing.lg,
    gap: spacing.md,
  },
  dividerLine: { flex: 1, height: 1, backgroundColor: theme.border },
  dividerText: { color: theme.textMuted, fontSize: 14 },
  socialRow: { flexDirection: 'row', gap: spacing.md },
  socialButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  socialDisabled: { opacity: 0.6 },
  socialText: { color: theme.text, fontSize: 16, fontWeight: '600' },
});

export default LoginScreen;
