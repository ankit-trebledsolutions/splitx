/**
 * Quiet mode for the promo seed and its cleanup. Loaded before any service,
 * it swaps out every way the server reaches a person, so writing through the
 * server's own services tells nobody anything:
 *
 *  - Device pushes (Expo), iPhone call pushes (APNs) and emails: off.
 *  - In-app notifications (the bell list): not written.
 *  - Reminder alarm sync (silent pushes to phones): off.
 *  - Live socket events: off (this process runs no socket server anyway; the
 *    live server is another process and hears nothing from this one).
 *  - Budget rings: off.
 *  - Last net: any outgoing web request (fetch, http2) throws.
 *
 * `refreshPhones` (cleanup only, on request) lets exactly one thing through:
 * the silent "read your reminders again" push that the server itself sends
 * when a group is deleted, so phones drop the alarms of deleted reminders.
 * Nothing is shown on the phone for it.
 *
 * `silenced` counts what was held back, for the run's summary.
 */
const http2 = require('http2');

const silenced = {};
const count = (label) => {
  silenced[label] = (silenced[label] ?? 0) + 1;
};

const SRC = '../../src';
const muteAll = (mod, label, { only } = {}) => {
  for (const name of Object.keys(mod)) {
    if (typeof mod[name] !== 'function') continue;
    if (only && !only.includes(name)) continue;
    mod[name] = async () => {
      count(label);
    };
  }
};

const install = ({ refreshPhones = false } = {}) => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, ...rest) => {
    if (refreshPhones && String(url).startsWith('https://exp.host/')) return realFetch(url, ...rest);
    count('blocked web request');
    throw new Error(`[quiet] outgoing request blocked: ${String(url).slice(0, 80)}`);
  };
  http2.connect = () => {
    count('blocked APNs connection');
    throw new Error('[quiet] APNs connection blocked');
  };

  const realtime = require(`${SRC}/realtime/socket`);
  for (const name of Object.keys(realtime)) {
    if (typeof realtime[name] !== 'function') continue;
    realtime[name] = name.startsWith('isViewing')
      ? () => false
      : () => {
          count('socket event');
        };
  }

  muteAll(require(`${SRC}/services/voipPush.service`), 'call push');
  muteAll(require(`${SRC}/services/email.service`), 'email');
  muteAll(require(`${SRC}/services/notification.service`), 'in-app notification', {
    only: ['notifyGroup', 'notifyUser'],
  });

  const reminderSync = require(`${SRC}/services/reminderSync.service`);
  muteAll(reminderSync, 'alarm sync', { only: refreshPhones ? ['upsert', 'remove'] : ['upsert', 'remove', 'refresh'] });

  // With refreshPhones the push service stays real, because reminderSync.refresh
  // goes through it; everything else that could push is muted above.
  if (!refreshPhones) {
    muteAll(require(`${SRC}/services/push.service`), 'push', {
      only: ['sendToUsers', 'sendToEachUser', 'sendToTokens'],
    });
  }

  const budgets = require(`${SRC}/services/budget.service`);
  for (const name of Object.keys(budgets)) {
    if (typeof budgets[name] === 'function' && /^(check|ring|send|sweep)/i.test(name)) {
      budgets[name] = async () => {
        count('budget check');
        return [];
      };
    }
  }

  muteAll(require(`${SRC}/services/faceScan.worker`), 'face scan', { only: ['kick', 'start'] });
};

module.exports = { install, silenced };
