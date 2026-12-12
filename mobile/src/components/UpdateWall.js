import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Modal,
  ScrollView,
  AppState,
  Linking,
  Image,
  Platform,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import GradientButton from './GradientButton';
import AppAlert from './AppAlert';
import { fetchAppRelease } from '../api/app.api';
import { APP_VERSION, setUpdateRequiredHandler } from '../api/client';
import { radius, spacing, useStyles, useTheme } from '../theme';

/**
 * Force update. Every build of the app has a number that goes up with each
 * release, the client sends it with every request, and an owner can set the
 * lowest build the server still lets in (admin panel > General Settings >
 * App Updates). A build below it is answered 426 APP_UPDATE_REQUIRED to
 * everything it asks, and this screen is shown over the whole app, with no
 * way to close it: the only button opens the download link the server sent
 * (the APK for now, the store page once Splix is listed).
 *
 * The screen comes up two ways. The quick one: the client's interceptor
 * announces the first 426 it sees. The early one: on launch and whenever the
 * app returns to the foreground, the server is asked outright, so the screen
 * is up before anything is tapped, and goes away again on its own if the
 * owner lowers the bar. Offline, neither can happen, and the app opens as
 * usual on what it has saved.
 *
 * A build that is allowed in but not the newest is told once per newer build,
 * with an ordinary alert it can wave away.
 *
 * <UpdateWallHost /> is mounted once at the app root, outside the navigator
 * and the auth provider: a build that is too old is too old on the sign-in
 * screen as well.
 */

// When the "update available" pop-up was last shown, and for which version:
// { version, at }. It comes back once a day until the update is installed,
// and straight away when an even newer version comes out.
const OFFERED_KEY = 'daizo.updateOffered';
const OFFER_EVERY_MS = 24 * 60 * 60 * 1000;

// "1.1.10" is newer than "1.1.9".
const isNewer = (a, b) => {
  const pa = String(a || '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
};

// iPhone: the App Store itself says which version is live, so a new release
// is offered the moment Apple puts it out, with nothing to set anywhere.
// { version, url, notes } or null (offline, Android, not found).
const BUNDLE_ID = 'com.daizo.app';
const fetchStoreRelease = async () => {
  if (Platform.OS !== 'ios') return null;
  try {
    const res = await fetch(`https://itunes.apple.com/lookup?bundleId=${BUNDLE_ID}&t=${Date.now()}`);
    const json = await res.json();
    const app = json?.results?.[0];
    if (!app?.version) return null;
    return {
      version: app.version,
      url: app.trackId ? `itms-apps://apps.apple.com/app/id${app.trackId}` : app.trackViewUrl,
      // Without its own "What's new" first line: the pop-up has that heading.
      notes: String(app.releaseNotes || '').replace(/^\s*what[’']?s new[:\s]*/i, '').trim(),
    };
  } catch {
    return null;
  }
};

const openLink = (url) => {
  if (!url) return;
  Linking.openURL(url).catch(() =>
    AppAlert.alert("Couldn't open the link", `Open it in your browser instead:\n${url}`)
  );
};

const shouldOffer = async (version) => {
  try {
    const last = JSON.parse((await AsyncStorage.getItem(OFFERED_KEY)) || 'null');
    if (last && last.version === version && Date.now() - last.at < OFFER_EVERY_MS) return false;
    await AsyncStorage.setItem(OFFERED_KEY, JSON.stringify({ version, at: Date.now() }));
  } catch {
    // Could not remember it: better told twice than never.
  }
  return true;
};

export const UpdateWallHost = () => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  // What the server said, while an update is required; null otherwise.
  const [release, setRelease] = useState(null);
  // A newer version that can wait: { version, url, notes }. Closable.
  const [offer, setOffer] = useState(null);

  const check = useCallback(async () => {
    const [verdict, store] = await Promise.all([
      fetchAppRelease().catch(() => null),
      fetchStoreRelease(),
    ]);
    // On iPhone the update is always on the App Store, whatever link the
    // server has (the Android APK).
    const storeUrl = store?.url;

    // Required: the owner raised the lowest build allowed (admin panel >
    // General Settings > App Updates). Nothing can close this one.
    if (verdict?.updateRequired) {
      setOffer(null);
      setRelease({
        ...verdict,
        downloadUrl: storeUrl || verdict.downloadUrl,
        latestVersion: store && isNewer(store.version, APP_VERSION) ? store.version : verdict.latestVersion,
      });
      return;
    }
    // Allowed in, or allowed in again: an owner may have lowered the bar
    // while the screen was up.
    setRelease(null);

    // Optional: a newer version is out. iPhone asks the App Store; Android
    // goes by the latest build set in the admin panel.
    let next = null;
    if (store && APP_VERSION && isNewer(store.version, APP_VERSION)) {
      next = { version: store.version, url: storeUrl, notes: store.notes };
    } else if (Platform.OS !== 'ios' && verdict?.updateAvailable && verdict.downloadUrl) {
      next = {
        version: verdict.latestVersion || `build ${verdict.latestBuild}`,
        url: verdict.downloadUrl,
        notes: verdict.notes || '',
      };
    }
    if (next && (await shouldOffer(next.version))) setOffer(next);
  }, []);

  useEffect(() => {
    setUpdateRequiredHandler((details) => setRelease((current) => current ?? details));
    check();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      setUpdateRequiredHandler(null);
      subscription.remove();
    };
  }, [check]);

  if (!release && offer) {
    return (
      <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => setOffer(null)}>
        <View style={styles.offerBackdrop}>
          <View style={styles.offerCard}>
            <TouchableOpacity
              style={styles.offerClose}
              onPress={() => setOffer(null)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Close"
            >
              <Ionicons name="close" size={18} color={theme.textMuted} />
            </TouchableOpacity>
            <Image source={require('../assets/daizo-logo.png')} style={styles.offerLogo} />
            <Text style={styles.offerTitle}>Update available</Text>
            <Text style={styles.offerText}>
              Daizo {offer.version} is ready. You have {APP_VERSION}.
            </Text>
            {offer.notes ? (
              <ScrollView style={styles.offerNotes} contentContainerStyle={{ padding: spacing.md }}>
                <Text style={styles.notesTitle}>WHAT’S NEW</Text>
                <Text style={styles.notesText}>{offer.notes}</Text>
              </ScrollView>
            ) : null}
            <GradientButton
              title="Update now"
              onPress={() => {
                setOffer(null);
                openLink(offer.url);
              }}
              style={styles.offerButton}
            />
          </View>
        </View>
      </Modal>
    );
  }

  if (!release) return null;

  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <View
        style={[
          styles.screen,
          { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.lg },
        ]}
      >
        <ScrollView contentContainerStyle={styles.content} bounces={false}>
          <View style={styles.badge}>
            <Ionicons name="cloud-download-outline" size={36} color={theme.accentGreen} />
          </View>
          <Text style={styles.title}>Update Daizo</Text>
          <Text style={styles.subtitle}>
            This version of Daizo is no longer supported. Install the latest version to keep using
            it.
          </Text>

          <View style={styles.versions}>
            <View style={styles.version}>
              <Text style={styles.versionLabel}>YOU HAVE</Text>
              <Text style={styles.versionValue}>{APP_VERSION || `build ${release.build}`}</Text>
            </View>
            <Ionicons name="arrow-forward" size={18} color={theme.textMuted} />
            <View style={styles.version}>
              <Text style={styles.versionLabel}>LATEST</Text>
              <Text style={[styles.versionValue, { color: theme.accentGreen }]}>
                {release.latestVersion || `build ${release.latestBuild || release.minBuild}`}
              </Text>
            </View>
          </View>

          {release.notes ? (
            <View style={styles.notes}>
              <Text style={styles.notesTitle}>WHAT’S NEW</Text>
              <Text style={styles.notesText}>{release.notes}</Text>
            </View>
          ) : null}
        </ScrollView>

        <View style={styles.footer}>
          {release.downloadUrl ? (
            <GradientButton title="Update now" onPress={() => openLink(release.downloadUrl)} />
          ) : (
            <Text style={styles.footnote}>Ask the Daizo team for the latest version.</Text>
          )}
          <Text style={styles.footnote}>
            Your groups, expenses and photos are kept. Once the new version is installed, open
            Daizo again.
          </Text>
        </View>
      </View>
    </Modal>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.background,
      paddingHorizontal: spacing.lg,
    },
    content: {
      flexGrow: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingVertical: spacing.lg,
    },
    badge: {
      width: 84,
      height: 84,
      borderRadius: 42,
      backgroundColor: 'rgba(0,196,208,0.12)',
      borderWidth: 1,
      borderColor: 'rgba(0,196,208,0.30)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      color: theme.text,
      fontSize: 26,
      fontWeight: '800',
      textAlign: 'center',
      marginTop: spacing.lg,
    },
    subtitle: {
      color: theme.textMuted,
      fontSize: 14,
      lineHeight: 21,
      textAlign: 'center',
      marginTop: spacing.sm,
      marginBottom: spacing.lg,
    },
    versions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      alignSelf: 'stretch',
    },
    version: {
      flex: 1,
      alignItems: 'center',
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.lg,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.sm,
    },
    versionLabel: { color: theme.textMuted, fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
    versionValue: { color: theme.text, fontSize: 17, fontWeight: '800', marginTop: 4 },
    notes: {
      alignSelf: 'stretch',
      marginTop: spacing.lg,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.lg,
      padding: spacing.md,
    },
    notesTitle: {
      color: theme.textMuted,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.8,
      marginBottom: spacing.xs + 2,
    },
    notesText: { color: theme.textSoft, fontSize: 14, lineHeight: 20 },
    footer: { gap: spacing.md },
    offerBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.6)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: spacing.lg,
    },
    offerCard: {
      alignSelf: 'stretch',
      alignItems: 'center',
      backgroundColor: theme.raised,
      borderRadius: radius.xl ?? 24,
      borderWidth: 1,
      borderColor: theme.border,
      padding: spacing.lg,
      paddingTop: spacing.xl,
    },
    offerClose: {
      position: 'absolute',
      top: spacing.md,
      right: spacing.md,
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.surface,
    },
    offerLogo: { width: 72, height: 72, borderRadius: 18 },
    offerTitle: { color: theme.text, fontSize: 22, fontWeight: '800', marginTop: spacing.md },
    offerText: { color: theme.textMuted, fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: spacing.xs },
    offerNotes: {
      alignSelf: 'stretch',
      maxHeight: 160,
      marginTop: spacing.md,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.lg,
    },
    offerButton: { alignSelf: 'stretch', marginTop: spacing.lg },
    footnote: {
      color: theme.textMuted,
      fontSize: 12,
      lineHeight: 17,
      textAlign: 'center',
    },
  });
