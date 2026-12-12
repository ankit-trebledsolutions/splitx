import { useSyncExternalStore } from 'react';
import { I18nManager, NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The currency amounts are shown in: ₹, $, € or £. Each person has their own
 * (Profile > Currency). Until they pick one it follows where the phone is:
 * the time zone first (it follows the person, even when the phone's language
 * is set to US English in India), then the phone's region. Anything else
 * shows dollars.
 *
 * Only the symbol and the way the number is grouped change (1,00,000 in
 * rupees, 100,000 in the others). Amounts are not converted.
 */

export const CURRENCIES = [
  { code: 'INR', symbol: '₹', name: 'Indian Rupee', locale: 'en-IN' },
  { code: 'USD', symbol: '$', name: 'US Dollar', locale: 'en-US' },
  { code: 'EUR', symbol: '€', name: 'Euro', locale: 'en-IE' },
  { code: 'GBP', symbol: '£', name: 'British Pound', locale: 'en-GB' },
];
const byCode = (code) => CURRENCIES.find((c) => c.code === code);

const STORAGE_KEY = 'daizo.currency';

const EURO_REGIONS = new Set([
  'AT', 'BE', 'HR', 'CY', 'EE', 'FI', 'FR', 'DE', 'GR', 'IE', 'IT', 'LV', 'LT', 'LU',
  'MT', 'NL', 'PT', 'SK', 'SI', 'ES', 'MC', 'SM', 'VA', 'AD', 'ME', 'XK',
]);
const EURO_ZONES = new Set([
  'Vienna', 'Brussels', 'Zagreb', 'Nicosia', 'Tallinn', 'Helsinki', 'Paris', 'Berlin',
  'Busingen', 'Athens', 'Dublin', 'Rome', 'Riga', 'Vilnius', 'Luxembourg', 'Malta',
  'Amsterdam', 'Lisbon', 'Bratislava', 'Ljubljana', 'Madrid', 'Monaco', 'San_Marino',
  'Vatican', 'Andorra', 'Podgorica',
]);

const fromTimeZone = (zone) => {
  if (!zone) return null;
  if (zone === 'Asia/Kolkata' || zone === 'Asia/Calcutta') return 'INR';
  if (zone === 'Europe/London' || zone === 'Europe/Belfast') return 'GBP';
  const [area, city] = zone.split('/');
  if (area === 'Europe' && EURO_ZONES.has(city)) return 'EUR';
  if (zone === 'Atlantic/Canary' || zone === 'Atlantic/Madeira' || zone === 'Atlantic/Azores') return 'EUR';
  if (zone.startsWith('America/') || zone.startsWith('US/') || zone === 'Pacific/Honolulu') {
    // Canada, Mexico and the rest of the Americas share these areas; the region
    // decides for them, and US time zones land on dollars either way.
    return 'USD';
  }
  return null;
};

const fromRegion = (region) => {
  if (!region) return null;
  if (region === 'IN') return 'INR';
  if (region === 'GB') return 'GBP';
  if (EURO_REGIONS.has(region)) return 'EUR';
  if (region === 'US') return 'USD';
  return null;
};

const phoneRegion = () => {
  try {
    const locale =
      Platform.OS === 'ios'
        ? NativeModules.SettingsManager?.settings?.AppleLocale ||
          NativeModules.SettingsManager?.settings?.AppleLanguages?.[0]
        : I18nManager.getConstants?.().localeIdentifier;
    const fallback = Intl.DateTimeFormat().resolvedOptions().locale;
    const match = String(locale || fallback || '').match(/[-_]([A-Z]{2})(?:\b|[-_@])/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
};

const phoneTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return null;
  }
};

// Where the phone is, as one of the four. A region outside them shows dollars.
export const detectCurrency = () => {
  const region = phoneRegion();
  const zoneGuess = fromTimeZone(phoneTimeZone());
  const regionGuess = fromRegion(region);
  // American time zones: the region can say it is not the US (Canada etc.),
  // which still lands on dollars; it only matters when the region is India,
  // Britain or the euro (someone travelling keeps their own).
  if (zoneGuess === 'USD' && regionGuess && regionGuess !== 'USD') return regionGuess;
  return zoneGuess || regionGuess || 'USD';
};

// { code, symbol, name, locale, auto }. auto: nobody picked it, it follows the phone.
let current = { ...byCode(detectCurrency()), auto: true };
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

export const getCurrency = () => current;
export const currencySymbol = () => current.symbol;

// Read once at launch, before the first screen (CurrencyGate in App.js).
export const loadCurrency = async () => {
  try {
    const saved = byCode(await AsyncStorage.getItem(STORAGE_KEY));
    if (saved) current = { ...saved, auto: false };
  } catch {
    // Keep the detected one.
  }
  emit();
  return current;
};

// Picked in Profile > Currency. Kept on the phone, and sent to the server so
// pushes and Tell Daizo answers can use it too (servers that don't know the
// field ignore it).
let onChosen = null;
export const setCurrencyChosenHandler = (fn) => {
  onChosen = fn;
};
export const chooseCurrency = async (code) => {
  const next = byCode(code);
  if (!next) return;
  current = { ...next, auto: false };
  emit();
  try {
    await AsyncStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Still applied for this session.
  }
  onChosen?.(code);
};

// The account's currency, from the server, for a phone that never picked one
// itself (a new phone, or after reinstalling). Kept like a pick, not re-sent.
export const applyAccountCurrency = async (code) => {
  const next = byCode(code);
  if (!next || !current.auto || next.code === current.code) return;
  current = { ...next, auto: false };
  emit();
  try {
    await AsyncStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Still applied for this session.
  }
};

const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const useCurrency = () => useSyncExternalStore(subscribe, getCurrency);
