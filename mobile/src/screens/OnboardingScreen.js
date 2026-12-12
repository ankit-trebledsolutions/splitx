import React, { useEffect, useRef, useState } from 'react';
import { View, Text, FlatList, Image, TouchableOpacity, StyleSheet, ActivityIndicator, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, RadialGradient, Stop, Rect } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import AppAlert from '../components/AppAlert';
import { codeFromText } from '../components/PasteInviteCard';
import GradientButton from '../components/GradientButton';
import { useInviteLinks } from '../invites/InviteLinkProvider';
import { spacing, useStyles, useTheme } from '../theme';
import { rupees } from '../utils/format';

/**
 * Five slides about what the app is for, then a "How are you starting?" step, shown once per install to someone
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

// "Start my own group" on the last step: after sign-up, MainTabs opens
// Create Group once instead of leaving them on an empty Home screen.
export const START_INTENT_KEY = 'daizo.onboarding.startIntent';
export const takeStartIntent = async () => {
  try {
    const value = await AsyncStorage.getItem(START_INTENT_KEY);
    if (value) await AsyncStorage.removeItem(START_INTENT_KEY);
    return value;
  } catch {
    return null;
  }
};

const OWE = '#F5883C';
const GREEN = '#00E5A0';
const BLUE = '#4A8CFF';

const SLIDES = [
  { key: 'groups', title: 'One app for\nevery group', body: 'Flatmates, family, your partner, office, trips. Chat, money, reminders and photos live together in each group.' },
  { key: 'split', title: 'Split bills,\nskip the maths', body: 'Add a bill in seconds. Daizo works out who owes whom and settles it in fewer payments.' },
  { key: 'remind', title: 'Reminders that\nactually ring', body: 'Set one reminder for the whole group. It rings on every phone like a real alarm, not a notification you swipe away.' },
  { key: 'plan', title: 'Plan anything\nin seconds', body: 'AI builds the day-by-day plan with stays and places to see. Chat and call your group in the same app.' },
  { key: 'memories', title: 'Every photo,\nall in one place', body: 'One shared gallery for any group: a trip, a party, a birthday. Face scan finds the photos you are in.' },
  { key: 'start' },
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

const GroupRow = ({ icon, color, name, meta }) => {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.line}>
      <View style={[styles.groupIcon, { backgroundColor: `${color}26` }]}>
        <Ionicons name={icon} size={17} color={color} />
      </View>
      <View style={styles.flex}>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.meta}>{meta}</Text>
      </View>
    </View>
  );
};

const HEROES = {
  groups: {
    back: (styles) => (
      <>
        <Label>FLAT 302 · CHAT</Label>
        <Text style={[styles.name, styles.gapTop]}>Rohan: who is getting milk?</Text>
        <Text style={styles.meta}>Meera: on it 🙋</Text>
      </>
    ),
    front: (styles) => (
      <>
        <Label>YOUR GROUPS</Label>
        <GroupRow icon="home" color={GREEN} name="Flat 302" meta="Rent due Friday" />
        <GroupRow icon="heart" color="#F97362" name="Family" meta="Mom's birthday plan" />
        <GroupRow icon="briefcase" color={BLUE} name="Office Lunch Fund" meta={`${rupees(2400)} collected`} />
        <GroupRow icon="airplane" color={OWE} name="Goa Trip" meta="3 days to go" />
      </>
    ),
  },
  remind: {
    back: (styles) => (
      <>
        <Label>REMINDER</Label>
        <Text style={[styles.name, styles.gapTop]}>Pay the rent · 1st of every month</Text>
        <Text style={styles.meta}>Rings for everyone in Flat 302</Text>
      </>
    ),
    front: (styles) => (
      <>
        <View style={styles.spread}>
          <Label>DAIZO ALARM</Label>
          <Ionicons name="alarm" size={16} color={GREEN} />
        </View>
        <Text style={styles.alarmTime}>9:00</Text>
        <Text style={styles.alarmFrom}>Reminder from Flat 302</Text>
        <Text style={[styles.name, styles.alarmTitle]}>Pay the rent</Text>
        <View style={[styles.row, styles.alarmButtons]}>
          <View style={[styles.alarmBtn, { backgroundColor: 'rgba(127,127,127,0.22)' }]}>
            <Text style={styles.alarmBtnText}>Snooze</Text>
          </View>
          <View style={[styles.alarmBtn, { backgroundColor: OWE }]}>
            <Text style={[styles.alarmBtnText, { color: '#FFFFFF' }]}>Stop</Text>
          </View>
        </View>
      </>
    ),
  },
  plan: {
    back: (styles) => (
      <>
        <Label>STAYS</Label>
        <Text style={[styles.name, styles.gapTop]}>Beach villa · 2 nights</Text>
        <Text style={[styles.meta, { color: GREEN }]}>Confirmed</Text>
      </>
    ),
    front: (styles) => (
      <>
        <View style={styles.spread}>
          <Label>DAY 1 · FRIDAY</Label>
          <Label color={GREEN}>PLANNED BY AI</Label>
        </View>
        <Activity icon="sunny-outline" color={OWE} title="Sunrise at Chapora Fort" time="6:00 AM" />
        <Activity icon="restaurant-outline" color="#00C4D0" title="Breakfast at a beach shack" time="8:30 AM" />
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
        <Text style={[styles.name, styles.gapTop]}>Dinner · {rupees(2400)}</Text>
        <Text style={styles.meta}>Split 4 ways</Text>
      </>
    ),
    front: (styles) => (
      <>
        <View style={styles.spread}>
          <Label>BALANCES</Label>
          <Label color={GREEN}>SIMPLIFIED</Label>
        </View>
        <Debt letter="R" color={BLUE} text="You owe Rohan" amount={rupees(600)} amountColor={OWE} action="Settle up" solid />
        <Debt letter="M" color={GREEN} text="Meera owes you" amount={rupees(450)} amountColor={GREEN} action="Received" />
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

const Choice = ({ icon, title, text, selected, busy, onPress }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <TouchableOpacity
      style={[styles.choice, selected && styles.choiceOn]}
      onPress={onPress}
      activeOpacity={0.85}
      accessibilityRole="button"
    >
      <View style={styles.choiceIcon}>
        <Ionicons name={icon} size={22} color={GREEN} />
      </View>
      <View style={styles.flex}>
        <Text style={styles.choiceTitle}>{title}</Text>
        <Text style={styles.choiceText}>{text}</Text>
      </View>
      {busy ? (
        <ActivityIndicator size="small" color={GREEN} />
      ) : (
        <Ionicons name={selected ? 'checkmark-circle' : 'chevron-forward'} size={22} color={selected ? GREEN : theme.textMuted} />
      )}
    </TouchableOpacity>
  );
};

const StartStep = ({ width, choice, busy, onInvited, onOwnGroup }) => {
  const styles = useStyles(makeStyles);
  return (
    <View style={[styles.slide, { width }]}>
      <View style={styles.startTop}>
        <Image source={require('../assets/daizo-logo.png')} style={styles.logo} resizeMode="contain" />
      </View>
      <Text style={styles.title}>{'How are you\nstarting?'}</Text>
      <Text style={styles.body}>We will take you to the right place as soon as your account is ready.</Text>
      <View style={styles.choices}>
        <Choice
          icon="link"
          title="A friend invited me"
          text="Copy the link they sent, then tap here. You join their group right after sign-up."
          selected={choice === 'invite'}
          busy={busy}
          onPress={onInvited}
        />
        <Choice
          icon="add-circle-outline"
          title="Start my own group"
          text="Flat, family, office or a trip. We open Create Group right after sign-up."
          selected={choice === 'create'}
          onPress={onOwnGroup}
        />
      </View>
    </View>
  );
};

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
  const { pendingCode, offer } = useInviteLinks();
  const [choice, setChoice] = useState(null);
  const [pasting, setPasting] = useState(false);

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

  // "A friend invited me": read the copied link. A code is handed to the
  // invite provider, which (see the effect above) goes on to sign-up and
  // opens the group's Join screen once they are in.
  const pasteInvite = async () => {
    setChoice('invite');
    AsyncStorage.removeItem(START_INTENT_KEY).catch(() => {});
    setPasting(true);
    try {
      const code = codeFromText(await Clipboard.getStringAsync());
      if (code) {
        offer(code);
        return;
      }
      AppAlert.alert(
        'No invite link copied',
        'Open the invite your friend sent, copy the link, then tap here again. You can also paste it after signing up.',
        [{ text: 'OK', style: 'cancel' }]
      );
    } catch {
      // nothing on the clipboard we can read; they can paste it after sign-up
    } finally {
      setPasting(false);
    }
  };

  const startOwnGroup = () => {
    setChoice('create');
    AsyncStorage.setItem(START_INTENT_KEY, 'createGroup').catch(() => {});
  };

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
          renderItem={({ item }) =>
            item.key === 'start' ? (
              <StartStep width={width} choice={choice} busy={pasting} onInvited={pasteInvite} onOwnGroup={startOwnGroup} />
            ) : (
              <Slide slide={item} width={width} />
            )
          }
          extraData={`${choice}-${pasting}`}
          horizontal
          pagingEnabled
          bounces={false}
          showsHorizontalScrollIndicator={false}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
          style={styles.flex}
        />

        <View style={styles.footer}>
          <GradientButton title={last ? 'Create my account' : index === SLIDES.length - 2 ? 'Get started' : 'Next'} onPress={next} />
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

    groupIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    alarmTime: { color: theme.text, fontSize: 44, fontWeight: '800', marginTop: 4, letterSpacing: -1 },
    alarmFrom: { color: GREEN, fontSize: 12, fontWeight: '700' },
    alarmTitle: { fontSize: 16, fontWeight: '800', marginTop: 2 },
    alarmButtons: { gap: 10, marginTop: 14 },
    alarmBtn: { flex: 1, borderRadius: 14, paddingVertical: 9, alignItems: 'center' },
    alarmBtnText: { color: theme.text, fontSize: 13, fontWeight: '800' },

    startTop: { alignItems: 'flex-start', paddingHorizontal: spacing.lg + 4, marginBottom: spacing.lg },
    logo: { width: 72, height: 72, borderRadius: 18 },
    choices: { gap: 12, marginTop: spacing.lg, paddingHorizontal: spacing.lg },
    choice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 14,
      borderRadius: 18,
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.border,
    },
    choiceOn: { borderColor: GREEN, backgroundColor: `${GREEN}14` },
    choiceIcon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: `${GREEN}1F`,
    },
    choiceTitle: { color: theme.text, fontSize: 16, fontWeight: '800' },
    choiceText: { color: theme.textMuted, fontSize: 13, lineHeight: 18, marginTop: 2 },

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
