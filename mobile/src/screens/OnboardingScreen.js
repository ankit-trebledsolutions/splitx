import React, { useEffect, useRef, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, RadialGradient, Stop, Rect } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import GradientButton from '../components/GradientButton';
import { useInviteLinks } from '../invites/InviteLinkProvider';
import { spacing, useStyles, useTheme } from '../theme';

/**
 * Three slides about what the app is for, shown once per install to someone
 * who is not signed in, before the sign-in screen (see RootNavigator). They
 * say why to use it; the app tour (src/tour) shows how, once signed in, so the
 * two never repeat each other. Skip, or either button on the last slide, marks
 * them seen for good on this phone.
 *
 * The look ("product cards"): each slide shows two pieces of the real app,
 * tilted, over a soft glow in the brand colours, with a big left-aligned title.
 */
export const ONBOARDING_SEEN_KEY = 'splix.onboarding.seen';

export const markOnboardingSeen = () => AsyncStorage.setItem(ONBOARDING_SEEN_KEY, '1').catch(() => {});

const OWE = '#F5883C';
const GREEN = '#00E5A0';
const BLUE = '#4A8CFF';

const SLIDES = [
  { key: 'plan', title: 'Plan the trip\ntogether', body: 'Chat, the day-by-day plan, stays and places to see, all in one group.' },
  { key: 'split', title: 'Split costs,\nskip the maths', body: 'See who owes whom, and settle up in fewer payments.' },
  { key: 'memories', title: 'Keep every\nmemory', body: 'One shared gallery for the trip. Face scan finds the photos you are in.' },
];

// ---- pieces of the app the slides show -------------------------------------

const Initial = ({ letter, color, overlap }) => {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.initial, { backgroundColor: color }, overlap && styles.overlap]}>
      <Text style={styles.initialText}>{letter}</Text>
    </View>
  );
};

const Label = ({ children, color }) => {
  const styles = useStyles(makeStyles);
  return <Text style={[styles.label, color && { color }]}>{children}</Text>;
};

const Activity = ({ icon, color, title, time }) => {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.line}>
      <Ionicons name={icon} size={20} color={color} />
      <View>
        <Text style={styles.name}>{title}</Text>
        <Text style={styles.meta}>{time}</Text>
      </View>
    </View>
  );
};

const Debt = ({ letter, color, text, amount, amountColor, action, solid }) => {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.line}>
      <Initial letter={letter} color={color} />
      <View style={styles.flex}>
        <Text style={styles.name}>{text}</Text>
        <Text style={[styles.amount, { color: amountColor }]}>{amount}</Text>
      </View>
      <View style={[styles.pill, solid ? { backgroundColor: OWE } : { borderWidth: 1, borderColor: GREEN }]}>
        <Text style={[styles.pillText, { color: solid ? '#FFFFFF' : GREEN }]}>{action}</Text>
      </View>
    </View>
  );
};

const Photo = ({ colors, height }) => {
  const styles = useStyles(makeStyles);
  return <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.photo, { height }]} />;
};

const PHOTOS = [
  [BLUE, '#00C4D0'],
  [GREEN, '#00C4D0'],
  [OWE, '#FFC857'],
  ['#9B6CFF', '#F97362'],
  [BLUE, '#9B6CFF'],
  ['#00C4D0', BLUE],
];

const HEROES = {
  plan: {
    back: (styles) => (
      <>
        <Label>STAYS</Label>
        <Text style={[styles.name, styles.gapTop]}>Hotel Ranjit · 2 nights</Text>
        <Text style={[styles.meta, { color: GREEN }]}>Confirmed</Text>
      </>
    ),
    front: (styles) => (
      <>
        <Label>DAY 1 · FRIDAY</Label>
        <Activity icon="sunny-outline" color={OWE} title="Sunrise at the fort" time="6:00 AM" />
        <Activity icon="restaurant-outline" color="#00C4D0" title="Breakfast street walk" time="8:30 AM" />
        <View style={[styles.line, styles.gapTop]}>
          <View style={styles.row}>
            <Initial letter="A" color={BLUE} />
            <Initial letter="R" color={GREEN} overlap />
            <Initial letter="M" color={OWE} overlap />
          </View>
          <Text style={styles.meta}>4 friends going</Text>
        </View>
      </>
    ),
  },
  split: {
    back: (styles) => (
      <>
        <Label>EXPENSE</Label>
        <Text style={[styles.name, styles.gapTop]}>Dinner · $84.00</Text>
        <Text style={styles.meta}>Split 4 ways</Text>
      </>
    ),
    front: (styles) => (
      <>
        <View style={styles.spread}>
          <Label>BALANCES</Label>
          <Label color={GREEN}>SIMPLIFIED</Label>
        </View>
        <Debt letter="R" color={BLUE} text="You owe Rohan" amount="$28.00" amountColor={OWE} action="Settle up" solid />
        <Debt letter="M" color={GREEN} text="Meera owes you" amount="$12.50" amountColor={GREEN} action="Received" />
      </>
    ),
  },
  memories: {
    back: (styles) => (
      <View style={styles.photoGrid}>
        <View style={styles.photoHalf}><Photo colors={[OWE, '#F97362']} height={70} /></View>
        <View style={styles.photoHalf}><Photo colors={['#9B6CFF', BLUE]} height={70} /></View>
      </View>
    ),
    front: (styles) => (
      <>
        <View style={styles.photoGrid}>
          {PHOTOS.map((colors) => (
            <View key={colors.join()} style={styles.photoThird}>
              <Photo colors={colors} height={62} />
            </View>
          ))}
        </View>
        <View style={styles.line}>
          <Ionicons name="scan-outline" size={20} color={GREEN} />
          <Text style={[styles.name, styles.flex]}>Face scan found 12 photos of you</Text>
        </View>
      </>
    ),
  },
};

// ---- the screen ------------------------------------------------------------

// Two soft spots of the brand colours behind the cards.
const Glow = ({ width }) => (
  <Svg width={width} height={420} style={StyleSheet.absoluteFill} pointerEvents="none">
    <Defs>
      <RadialGradient id="teal" cx="62%" cy="38%" r="50%">
        <Stop offset="0" stopColor="#00C4D0" stopOpacity="0.38" />
        <Stop offset="1" stopColor="#00C4D0" stopOpacity="0" />
      </RadialGradient>
      <RadialGradient id="blue" cx="30%" cy="58%" r="45%">
        <Stop offset="0" stopColor={BLUE} stopOpacity="0.34" />
        <Stop offset="1" stopColor={BLUE} stopOpacity="0" />
      </RadialGradient>
    </Defs>
    <Rect width="100%" height="100%" fill="url(#teal)" />
    <Rect width="100%" height="100%" fill="url(#blue)" />
  </Svg>
);

const Slide = ({ slide, width }) => {
  const styles = useStyles(makeStyles);
  const hero = HEROES[slide.key];
  const cardWidth = Math.min(width - 64, 300);
  return (
    <View style={[styles.slide, { width }]}>
      <View style={styles.hero}>
        <View style={[styles.card, styles.backCard, { width: cardWidth - 26 }]}>{hero.back(styles)}</View>
        <View style={[styles.card, styles.frontCard, { width: cardWidth }]}>{hero.front(styles)}</View>
      </View>
      <Text style={styles.title}>{slide.title}</Text>
      <Text style={styles.body}>{slide.body}</Text>
    </View>
  );
};

const OnboardingScreen = ({ navigation }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const list = useRef(null);
  const [index, setIndex] = useState(0);
  const last = index === SLIDES.length - 1;
  const { pendingCode } = useInviteLinks();

  const finish = (route) => {
    markOnboardingSeen();
    navigation.replace(route);
  };

  // Opened from an invite link: they already know why they are here, so
  // straight on to sign-up, where the invite is waiting.
  useEffect(() => {
    if (pendingCode) finish('Register');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCode]);

  const next = () => {
    if (last) finish('Register');
    else list.current?.scrollToIndex({ index: index + 1, animated: true });
  };

  return (
    <View style={styles.screen}>
      <Glow width={width} />
      <StatusBar style={theme.statusBar} />
      <SafeAreaView style={styles.flex}>
        <View style={styles.header}>
          {SLIDES.map((s, i) => (
            <View key={s.key} style={[styles.bar, i <= index && styles.barOn]} />
          ))}
          <TouchableOpacity
            onPress={() => finish('Login')}
            disabled={last}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            activeOpacity={0.7}
          >
            <Text style={[styles.skip, last && styles.invisible]}>Skip</Text>
          </TouchableOpacity>
        </View>

        <FlatList
          ref={list}
          data={SLIDES}
          keyExtractor={(s) => s.key}
          renderItem={({ item }) => <Slide slide={item} width={width} />}
          horizontal
          pagingEnabled
          bounces={false}
          showsHorizontalScrollIndicator={false}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
          style={styles.flex}
        />

        <View style={styles.footer}>
          <GradientButton title={last ? 'Get started' : 'Next'} onPress={next} />
          <TouchableOpacity
            style={styles.secondary}
            disabled={!last}
            onPress={() => finish('Login')}
            activeOpacity={0.7}
          >
            <Text style={[styles.secondaryText, !last && styles.invisible]}>I already have an account</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </View>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.background },
    flex: { flex: 1 },
    row: { flexDirection: 'row' },
    spread: { flexDirection: 'row', justifyContent: 'space-between' },
    invisible: { opacity: 0 },
    gapTop: { marginTop: 8 },

    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.md,
    },
    bar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: theme.border },
    barOn: { backgroundColor: GREEN },
    skip: { color: theme.text, fontSize: 14, fontWeight: '700', marginLeft: spacing.sm + 2 },

    slide: { flex: 1, justifyContent: 'center' },
    hero: { height: 310, marginBottom: spacing.md },
    card: {
      position: 'absolute',
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 20,
      padding: 16,
      shadowColor: '#000',
      shadowOpacity: theme.isDark ? 0.5 : 0.15,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 16 },
      elevation: 12,
    },
    backCard: { left: 58, top: 20, opacity: 0.55, transform: [{ rotate: '7deg' }] },
    frontCard: { left: 30, top: 66, transform: [{ rotate: '-3deg' }] },

    label: { color: theme.textMuted, fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
    line: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
    name: { color: theme.text, fontSize: 14, fontWeight: '600' },
    meta: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
    amount: { fontSize: 14, fontWeight: '800', marginTop: 1 },
    initial: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: theme.card,
    },
    overlap: { marginLeft: -9 },
    initialText: { color: '#04121C', fontSize: 12, fontWeight: '800' },
    pill: { borderRadius: 14, paddingHorizontal: 11, paddingVertical: 6 },
    pillText: { fontSize: 12, fontWeight: '700' },
    photoGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -3 },
    photoHalf: { width: '50%', padding: 3 },
    photoThird: { width: '33.333%', padding: 3 },
    photo: { borderRadius: 12 },

    title: {
      color: theme.text,
      fontSize: 32,
      lineHeight: 38,
      fontWeight: '800',
      paddingHorizontal: spacing.lg + 4,
    },
    body: {
      color: theme.textMuted,
      fontSize: 15,
      lineHeight: 22,
      marginTop: spacing.sm + 2,
      paddingHorizontal: spacing.lg + 4,
    },

    footer: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
    secondary: { alignItems: 'center', paddingVertical: spacing.md },
    secondaryText: { color: theme.text, fontSize: 14, fontWeight: '600' },
  });

export default OnboardingScreen;
