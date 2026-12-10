/**
 * What the "Just me" screens share: the spending categories (label, emoji,
 * colour), where an older group category lands, the category guessed from a
 * description, the phone's time zone and month keys like "2026-12".
 */

// In the order the add-expense chips show them (design screen 5). `chip` is
// the emoji on that chip where it differs from the one in lists.
export const SPENDING_CATEGORIES = [
  { key: 'food', icon: 'restaurant-outline', label: 'Food', emoji: '🍔', color: '#F5883C' },
  { key: 'shopping', icon: 'bag-handle-outline', label: 'Shopping', emoji: '🛍️', color: '#B79CFF' },
  { key: 'travel', icon: 'car-outline', label: 'Travel', emoji: '✈️', chip: '🚕', color: '#17E695' },
  { key: 'utilities', icon: 'home-outline', label: 'Rent and bills', emoji: '🏠', color: '#4A7DF7' },
  { key: 'fun', icon: 'film-outline', label: 'Fun', emoji: '🎬', color: '#F5B342' },
  { key: 'health', icon: 'medkit-outline', label: 'Health', emoji: '💊', color: '#F87171' },
  { key: 'education', icon: 'school-outline', label: 'Education', emoji: '📚', color: '#5BC0EB' },
  { key: 'stay', icon: 'bed-outline', label: 'Stay', emoji: '🏨', color: '#00C4D0' },
  { key: 'general', icon: 'receipt-outline', label: 'General', emoji: '🧾', color: '#8A97A6' },
  { key: 'other', icon: 'cube-outline', label: 'Other', emoji: '📦', color: '#8A97A6' },
];

// The chips on the add-expense screen: the seven the design shows, then "+ Other".
export const CHIP_CATEGORIES = ['food', 'shopping', 'travel', 'utilities', 'fun', 'health', 'education'];
// What "+ Other" opens: the rest.
export const MORE_CATEGORIES = ['stay', 'general', 'other'];

const BY_KEY = Object.fromEntries(SPENDING_CATEGORIES.map((c) => [c.key, c]));

// Group expenses from before this module can carry older keys; "rent" counts
// under Rent and bills (the server does the same).
const LEGACY = { transport: 'travel', housing: 'utilities', entertainment: 'fun', rent: 'utilities' };
export const spendingKey = (category) => {
  const key = typeof category === 'string' && category ? category : 'general';
  return LEGACY[key] ?? key;
};

/** { key, label, emoji, color } for any stored category; unknown ones are Other. */
export const categoryOf = (category) => BY_KEY[spendingKey(category)] ?? { ...BY_KEY.other, key: spendingKey(category) };

/**
 * The category a description most likely means ("Swiggy dinner" → food), or
 * null. Whole words or word starts, case ignored; the first list that matches wins.
 */
const KEYWORDS = [
  ['food', ['sandwich', 'momos', 'momo', 'thali', 'dosa', 'idli', 'paratha', 'samosa', 'maggi', 'pasta', 'noodles', 'juice', 'icecream', 'dessert', 'cake', 'bakery', 'dhaba', 'meal', 'meals', 'groceries', 'grocery', 'blinkit', 'zepto', 'bigbasket', 'barbeque', 'bbq', 'drinks', 'swiggy', 'zomato', 'dinner', 'lunch', 'breakfast', 'food', 'restaurant', 'cafe', 'coffee', 'chai', 'tea', 'pizza', 'burger', 'biryani', 'dominos', 'kfc', 'mcdonald', 'starbucks', 'snack', 'grocer', 'bigbasket', 'blinkit', 'zepto', 'instamart', 'dmart', 'milk', 'vegetable', 'fruit', 'bakery', 'dosa']],
  ['travel', ['uber', 'ola', 'rapido', 'cab', 'taxi', 'auto', 'metro', 'bus', 'train', 'irctc', 'flight', 'indigo', 'petrol', 'diesel', 'fuel', 'parking', 'toll', 'fastag', 'makemytrip', 'redbus']],
  ['fun', ['netflix', 'prime', 'hotstar', 'spotify', 'movie', 'pvr', 'inox', 'bookmyshow', 'concert', 'game', 'gaming', 'youtube', 'party', 'pub', 'bar', 'beer']],
  ['shopping', ['amazon', 'flipkart', 'myntra', 'ajio', 'meesho', 'nykaa', 'shopping', 'clothes', 'shoes', 'shirt', 'jeans', 'gift', 'mall', 'decathlon', 'ikea']],
  ['utilities', ['rent', 'electricity', 'bill', 'wifi', 'internet', 'broadband', 'airtel', 'jio', 'vodafone', 'recharge', 'gas', 'water', 'maintenance', 'emi', 'insurance', 'dth', 'cylinder']],
  ['health', ['gym', 'doctor', 'medicine', 'pharmacy', 'apollo', 'pharmeasy', 'hospital', 'clinic', 'dentist', 'yoga', 'medical', 'tablets', 'cult', 'checkup']],
  ['education', ['course', 'udemy', 'coursera', 'book', 'books', 'tuition', 'school', 'college', 'fees', 'exam', 'class', 'classes', 'stationery']],
  ['stay', ['hotel', 'airbnb', 'oyo', 'hostel', 'resort', 'villa']],
];
export const guessCategory = (description) => {
  const words = String(description ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return null;
  for (const [key, list] of KEYWORDS) {
    if (words.some((word) => list.some((hint) => word === hint || (hint.length >= 4 && word.startsWith(hint))))) {
      return key;
    }
  }
  return null;
};

export const PAID_WITH = [
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'cash', label: 'Cash' },
];
export const paidWithLabel = (value) =>
  ({ upi: 'UPI', card: 'Card', cash: 'Cash', other: 'Other' })[value] ?? null;

/** This phone's time zone, for the server's month and "today" (it falls back to India). */
export const phoneTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');

/** "2026-12" for the month a date is in, on this phone. */
export const monthKeyOf = (date = new Date()) => {
  const d = new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
export const currentMonth = () => monthKeyOf(new Date());

export const shiftMonth = (month, by) => {
  const [y, m] = month.split('-').map(Number);
  return monthKeyOf(new Date(y, m - 1 + by, 1));
};

const partsOf = (month) => {
  const [y, m] = String(month ?? currentMonth()).split('-').map(Number);
  return { year: y, index: m - 1 };
};
/** "December 2026" */
export const monthTitle = (month) => {
  const { year, index } = partsOf(month);
  return `${MONTHS[index]} ${year}`;
};
/** "December" */
export const monthName = (month) => MONTHS[partsOf(month).index];
/** "Dec" */
export const monthShort = (month) => MONTHS[partsOf(month).index].slice(0, 3);
/** "DECEMBER" for card labels. */
export const monthUpper = (month) => monthName(month).toUpperCase();

/** Days left in the month after today, on this phone (0 on the last day). */
export const daysLeftInMonth = (now = new Date()) =>
  new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();
