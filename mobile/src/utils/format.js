import { getCurrency } from './currency';

// Every amount on screen is whole units (Rishi, 9 Dec 2026: "remove the decimal
// everywhere"). Stored amounts keep their paise; only the display rounds. The
// symbol and the grouping (1,00,000 or 100,000) follow the person's currency
// (Profile > Currency, utils/currency.js).
export const groupDigits = (amount) =>
  Math.round(Math.abs(Number(amount) || 0)).toLocaleString(getCurrency().locale);
const wholeRupees = groupDigits;

export const formatMoney = (amount, currency = getCurrency().symbol) => `${currency}${wholeRupees(amount)}`;

export const formatDate = (value) =>
  new Date(value).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

export const usd = (amount = 0) => `${getCurrency().symbol}${wholeRupees(amount)}`;

// "2 – 10 Sep" / "28 Sep – 3 Oct" / "2 Sep" / "28 Dec 2026 – 3 Jan 2027"
export const formatDateRange = (startValue, endValue) => {
  const start = new Date(startValue);
  const end = new Date(endValue ?? startValue);
  const thisYear = new Date().getFullYear();
  const showYear = start.getFullYear() !== thisYear || end.getFullYear() !== thisYear;
  const part = (date, withMonth) =>
    date.toLocaleDateString('en-GB', {
      day: 'numeric',
      ...(withMonth ? { month: 'short' } : {}),
      ...(withMonth && showYear ? { year: 'numeric' } : {}),
    });
  if (start.toDateString() === end.toDateString()) return part(start, true);
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
  return `${part(start, !sameMonth)} – ${part(end, true)}`;
};

export const formatTime = (value) =>
  new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

// "TODAY · AUG 15" / "YESTERDAY · AUG 14" / "AUG 12"
export const formatDayDivider = (value) => {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);

  const stamp = date
    .toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    .toUpperCase();

  if (sameDay(date, today)) return `TODAY · ${stamp}`;
  if (sameDay(date, yesterday)) return `YESTERDAY · ${stamp}`;
  return stamp;
};

// "Aug 16, 2025 at 10:00 AM"
export const formatDateTime = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return `${date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })} at ${formatTime(date)}`;
};

export const isToday = (value) => value && sameDay(new Date(value), new Date());

// "Just now" / "2 mins ago" / "1 hour ago" / "Yesterday" / "Aug 12, 2026"
export const timeAgo = (value) => {
  const seconds = Math.floor((Date.now() - new Date(value).getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return formatDate(value);
};

export const initials = (name = '') =>
  name
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

// "₹38,400" / "₹450.50": Indian digit grouping like usd(), but no ".00" on
// whole rupees, as the My spending screens show amounts (Just me module).
// "Kashish Jamwal" → "Kashish J.": for rows where the full name gets cut off.
export const shortName = (name = '') => {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? '';
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
};

// "₹63,508": whole rupees only, for headline totals where paise just add clutter.
export const rupeesRound = (amount = 0) => `${getCurrency().symbol}${wholeRupees(amount)}`;

export const rupees = (amount = 0) => `${getCurrency().symbol}${wholeRupees(amount)}`;
