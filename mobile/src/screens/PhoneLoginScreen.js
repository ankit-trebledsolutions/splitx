import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Modal, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AuthLayout from '../components/AuthLayout';
import GradientButton from '../components/GradientButton';
import AppAlert from '../components/AppAlert';
import { useAuth } from '../context/AuthContext';
import { COUNTRIES, phoneErrorText } from '../config/phoneLogin';
import { phoneSendCodeRequest, emailSendCodeRequest } from '../api/auth.api';
import { radius, spacing, useStyles, useTheme } from '../theme';

const DEFAULT_CODE_LENGTH = 6;
const RESEND_SECONDS = 30;

/**
 * Sign up or log in with a phone number. One screen, two steps:
 *   number: pick the country, type the number, Send code
 *   code:   the 6 boxes. Filling the last box signs in by itself. iPhone shows
 *           the SMS code above the keyboard; Android offers it from the SMS
 *           (autofill), so usually nobody types it.
 * Our server sends the SMS (MSG91) and checks the code.
 * New numbers get an account on the server; the usual Complete Profile screen
 * then asks for the name and username.
 */
const PhoneLoginScreen = ({ navigation, route }) => {
  // mode 'link': signed in already (Edit Profile → Confirm my number).
  const linking = route?.params?.mode === 'link';
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { loginWithPhone, loginWithEmailCode, linkPhone } = useAuth();
  // 'sms', or 'email': the code by email, for people outside India (SMS is
  // India only) and for anyone whose SMS does not arrive.
  const [channel, setChannel] = useState(route?.params?.channel === 'email' && !linking ? 'email' : 'sms');
  const [email, setEmail] = useState('');
  const byEmail = channel === 'email';
  const [codeLength, setCodeLength] = useState(DEFAULT_CODE_LENGTH);
  const [country, setCountry] = useState(COUNTRIES[0]);
  const [picking, setPicking] = useState(false);
  const [number, setNumber] = useState('');
  const [step, setStep] = useState('number');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const busy = useRef(false);
  const codeRef = useRef(null);

  const e164 = `${country.dial}${number}`;
  const shownNumber = `${country.dial} ${number}`;

  useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const timer = setInterval(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  const switchToEmail = () => {
    setChannel('email');
    setStep('number');
    setCode('');
    setSecondsLeft(0);
  };

  // A server without email codes yet: point to the other ways in.
  const emailNotReady = () =>
    AppAlert.alert(
      'Email codes are coming soon',
      'For now, sign in with your email and password, Google or Apple.',
      [{ text: 'OK', onPress: () => (navigation.canGoBack() ? navigation.goBack() : null) }]
    );

  const sendEmail = async () => {
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      AppAlert.alert('Check the email', 'Please enter a valid email address.');
      return;
    }
    setSending(true);
    try {
      const { retryAfter, length } = await emailSendCodeRequest(address);
      if (Number(length) >= 4 && Number(length) <= 8) setCodeLength(Number(length));
      setStep('code');
      setCode('');
      setSecondsLeft(Number(retryAfter) > 0 ? Number(retryAfter) : RESEND_SECONDS);
      setTimeout(() => codeRef.current?.focus(), 300);
    } catch (err) {
      if (err.status === 404 || err.status === 405) {
        emailNotReady();
        return;
      }
      const wait = Number(err.details?.retryAfter);
      if (step === 'code' && wait > 0) setSecondsLeft(wait);
      AppAlert.alert('Could not send the code', phoneErrorText(err));
    } finally {
      setSending(false);
    }
  };

  const send = async () => {
    if (byEmail) {
      await sendEmail();
      return;
    }
    // India: exactly 10 digits starting 6 to 9. Elsewhere lengths vary a little.
    const valid = country.code === 'IN' ? /^[6-9]\d{9}$/.test(number) : number.length >= country.digits - 1;
    if (!valid) {
      AppAlert.alert('Check the number', `Please enter your ${country.digits}-digit mobile number.`);
      return;
    }
    setSending(true);
    try {
      const { retryAfter, length } = await phoneSendCodeRequest(e164);
      if (Number(length) >= 4 && Number(length) <= 8) setCodeLength(Number(length));
      setStep('code');
      setCode('');
      setSecondsLeft(Number(retryAfter) > 0 ? Number(retryAfter) : RESEND_SECONDS);
      setTimeout(() => codeRef.current?.focus(), 300);
    } catch (err) {
      // Asked too soon: the server says how long to wait.
      const wait = Number(err.details?.retryAfter);
      if (step === 'code' && wait > 0) setSecondsLeft(wait);
      AppAlert.alert('Could not send the code', phoneErrorText(err));
    } finally {
      setSending(false);
    }
  };

  const onCode = async (text) => {
    const digits = text.replace(/\D/g, '').slice(0, codeLength);
    setCode(digits);
    if (digits.length !== codeLength || busy.current) return;
    busy.current = true;
    setVerifying(true);
    try {
      if (linking) {
        await linkPhone(e164, digits);
        AppAlert.alert('Number confirmed', `${shownNumber} is now on your account. You can sign in with it too.`, [
          { text: 'OK', onPress: () => navigation.goBack() },
        ]);
      } else if (byEmail) {
        await loginWithEmailCode(email.trim().toLowerCase(), digits);
      } else {
        // Success sets the signed-in user and the navigator moves on by itself.
        await loginWithPhone(e164, digits);
      }
    } catch (err) {
      setCode('');
      AppAlert.alert(linking ? 'Could not confirm the number' : 'Could not sign in', phoneErrorText(err));
    } finally {
      busy.current = false;
      setVerifying(false);
    }
  };

  const shown = Math.max(secondsLeft, 0);

  if (step === 'code') {
    return (
      <AuthLayout
        title="Enter the code"
        subtitle={
          byEmail
            ? `We sent a ${codeLength}-digit code to ${email.trim()}. Check spam if it is not in your inbox.`
            : `We sent a ${codeLength}-digit code by SMS to ${shownNumber}.`
        }
        onBack={() => setStep('number')}
      >
        <View style={styles.boxesRow}>
          {Array.from({ length: codeLength }).map((_, i) => {
            const digit = code[i];
            const active = i === code.length && code.length < codeLength;
            return (
              <View key={i} style={[styles.box, (digit || active) && styles.boxFilled]}>
                <Text style={styles.boxDigit}>{digit ?? ''}</Text>
              </View>
            );
          })}
          <TextInput
            ref={codeRef}
            value={code}
            onChangeText={onCode}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete={byEmail ? 'one-time-code' : 'sms-otp'}
            importantForAutofill="yes"
            autoFocus
            caretHidden
            selectionColor="transparent"
            underlineColorAndroid="transparent"
            style={styles.overlayInput}
          />
        </View>

        <View style={styles.statusRow}>
          {verifying ? (
            <View style={styles.verifyingRow}>
              <ActivityIndicator color={theme.accentGreen} />
              <Text style={styles.mutedText}>{linking ? 'Confirming…' : 'Signing you in…'}</Text>
            </View>
          ) : secondsLeft > 0 ? (
            <Text style={styles.mutedText}>
              Resend code in <Text style={styles.link}>0:{String(shown).padStart(2, '0')}</Text>
            </Text>
          ) : (
            <TouchableOpacity onPress={send} disabled={sending}>
              <Text style={styles.link}>{sending ? 'Sending…' : 'Resend code'}</Text>
            </TouchableOpacity>
          )}
        </View>

        <TouchableOpacity style={styles.changeWrap} onPress={() => setStep('number')}>
          <Text style={styles.mutedText}>
            {byEmail ? 'Wrong email?' : 'Wrong number?'} <Text style={styles.link}>Change it</Text>
          </Text>
        </TouchableOpacity>

        {!byEmail && !linking ? (
          <TouchableOpacity style={styles.changeWrap} onPress={switchToEmail}>
            <Text style={styles.mutedText}>
              No SMS? <Text style={styles.link}>Get the code by email</Text>
            </Text>
          </TouchableOpacity>
        ) : null}
      </AuthLayout>
    );
  }

  if (byEmail) {
    return (
      <AuthLayout
        title="Continue with email"
        subtitle="We'll email you a code. New here? This creates your account."
        onBack={() => (navigation.canGoBack() && route?.params?.channel === 'email' ? navigation.goBack() : setChannel('sms'))}
      >
        <Text style={styles.label}>Email</Text>
        <TextInput
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          placeholderTextColor={theme.textMuted}
          keyboardType="email-address"
          textContentType="emailAddress"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          style={[styles.numberInput, styles.emailInput]}
        />
        <GradientButton title="Send code" onPress={send} loading={sending} style={styles.sendBtn} />
        <TouchableOpacity style={styles.changeWrap} onPress={() => setChannel('sms')}>
          <Text style={styles.mutedText}>
            In India? <Text style={styles.link}>Use your phone number</Text>
          </Text>
        </TouchableOpacity>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={linking ? 'Confirm your number' : 'Continue with phone'}
      subtitle={linking ? "We'll text you a code to check the number is yours." : "We'll text you a code. New here? This creates your account."}
      onBack={navigation.canGoBack() ? navigation.goBack : undefined}
    >
      <Text style={styles.label}>Mobile number</Text>
      <View style={styles.phoneRow}>
        <TouchableOpacity style={styles.countryBtn} onPress={() => setPicking(true)} disabled={COUNTRIES.length < 2} activeOpacity={0.8}>
          <Text style={styles.countryText}>
            {country.flag} {country.dial}
          </Text>
          {COUNTRIES.length > 1 && <Ionicons name="chevron-down" size={16} color={theme.textMuted} />}
        </TouchableOpacity>
        <TextInput
          value={number}
          onChangeText={(t) => setNumber(t.replace(/\D/g, '').replace(/^0+/, '').slice(0, 12))}
          placeholder={country.code === 'IN' ? '98765 43210' : 'Phone number'}
          placeholderTextColor={theme.textMuted}
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel-national"
          autoFocus
          style={styles.numberInput}
        />
      </View>

      <GradientButton title="Send code" onPress={send} loading={sending} style={styles.sendBtn} />
      <Text style={styles.small}>Standard SMS rates may apply.</Text>
      {!linking ? (
        <TouchableOpacity style={styles.changeWrap} onPress={switchToEmail}>
          <Text style={styles.mutedText}>
            Not in India? <Text style={styles.link}>Get the code by email</Text>
          </Text>
        </TouchableOpacity>
      ) : null}

      <Modal visible={picking} transparent animationType="fade" onRequestClose={() => setPicking(false)}>
        <Pressable style={styles.backdrop} onPress={() => setPicking(false)}>
          <View style={styles.sheet}>
            {COUNTRIES.map((c) => (
              <TouchableOpacity
                key={c.code}
                style={styles.countryRow}
                onPress={() => {
                  setCountry(c);
                  setPicking(false);
                }}
              >
                <Text style={styles.countryRowText}>
                  {c.flag}  {c.name}
                </Text>
                <Text style={styles.mutedText}>{c.dial}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </Pressable>
      </Modal>
    </AuthLayout>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    label: { color: theme.textMuted, fontSize: 14, fontWeight: '600', marginBottom: spacing.sm },
    emailInput: { flex: 0 },
    phoneRow: { flexDirection: 'row', gap: spacing.sm },
    countryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: spacing.md,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.md,
    },
    countryText: { color: theme.text, fontSize: 16, fontWeight: '600' },
    numberInput: {
      flex: 1,
      color: theme.text,
      fontSize: 18,
      letterSpacing: 0.5,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.md,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.md,
    },
    sendBtn: { marginTop: spacing.xl },
    small: { color: theme.textMuted, fontSize: 12, textAlign: 'center', marginTop: spacing.md },
    overlayInput: {
      ...StyleSheet.absoluteFillObject,
      color: 'transparent',
      backgroundColor: 'transparent',
      fontSize: 1,
      padding: 0,
    },
    boxesRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
    box: {
      flex: 1,
      aspectRatio: 0.82,
      borderRadius: radius.md,
      backgroundColor: theme.surface,
      borderWidth: 1.5,
      borderColor: theme.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    boxFilled: { borderColor: theme.accentGreen },
    boxDigit: { color: theme.text, fontSize: 28, fontWeight: '700' },
    statusRow: { alignItems: 'center', marginTop: spacing.xl, minHeight: 24 },
    verifyingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    mutedText: { color: theme.textMuted, fontSize: 15 },
    link: { color: theme.accentGreen, fontSize: 15, fontWeight: '700' },
    changeWrap: { alignItems: 'center', marginTop: spacing.lg },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: spacing.xl },
    sheet: { backgroundColor: theme.surface, borderRadius: radius.lg, paddingVertical: spacing.sm },
    countryRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.lg,
    },
    countryRowText: { color: theme.text, fontSize: 16 },
  });

export default PhoneLoginScreen;
