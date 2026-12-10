import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import { rupees } from '../utils/format';
import { shownAmounts } from '../utils/savedTotals';

/**
 * A headline money total that counts up to its value: from 0 the first time
 * it is shown in this run of the app, and from the old number to the new one
 * when the value really changes. Coming back to a screen whose number has not
 * changed shows it at once. With Reduce Motion (iPhone) or Remove animations
 * (Android) on, the number is simply shown.
 *
 * Only for the summary numbers (Home's Net Balance, You Owe and Owed To You;
 * the Expenses tab's My spending total and You owe / You get; a group's Total
 * Spent, You Owe and Owed You). Lists, balance rows, chat cards and Settle up
 * amounts stay plain text, shown at once.
 *
 *   value    the amount in rupees (may be negative)
 *   id       this number's name for the whole app ("home.net",
 *            "group.<id>.spent"): what it last showed is remembered under it
 *   signed   put "-" before a negative amount (Net Balance); otherwise the
 *            amount shows without a sign, as rupees() does
 *   other props go to the Text (style, numberOfLines, adjustsFontSizeToFit…).
 *   Inside another Text it takes that Text's look.
 */
const DURATION = 700;
const easeOut = (t) => 1 - (1 - t) ** 3;

let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled()
  .then((on) => {
    reduceMotion = Boolean(on);
  })
  .catch(() => {});
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (on) => {
  reduceMotion = Boolean(on);
});

// ₹ and whole rupees at every step, and the minus sign only once the number
// shown is below zero.
const asText = (amount, signed) => `${signed && Math.round(amount) < 0 ? '-' : ''}${rupees(amount)}`;

const CountUpAmount = ({ value, id, signed = false, ...textProps }) => {
  const target = Math.round(Number(value) || 0);
  const [shown, setShown] = useState(() => {
    const last = id ? shownAmounts.get(id) : undefined;
    if (reduceMotion || last === target) return target;
    return last ?? 0;
  });
  const now = useRef(shown);
  now.current = shown;

  useEffect(() => {
    const from = now.current;
    if (id) shownAmounts.set(id, target);
    if (from === target || reduceMotion) {
      setShown(target);
      return undefined;
    }
    const start = Date.now();
    let frame = null;
    const step = () => {
      const t = Math.min(1, (Date.now() - start) / DURATION);
      setShown(t >= 1 ? target : from + (target - from) * easeOut(t));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, id]);

  return (
    <Text accessibilityLabel={asText(target, signed)} {...textProps}>
      {asText(shown, signed)}
    </Text>
  );
};

export default CountUpAmount;
