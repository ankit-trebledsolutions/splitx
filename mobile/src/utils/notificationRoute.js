// Where a notification leads when tapped: the same answer whether it was tapped
// in the in-app list or as a push on the lock screen.
import { serverIdOrNull } from './serverId';

// Notifications about something inside a group open that group on the right tab.
const GROUP_TAB = {
  expense: 'expenses',
  task: 'tasks',
  reminder: 'reminders',
  itinerary: 'itinerary',
  photo: 'gallery',
  attraction: 'attractions',
  stay: 'stays',
  member: 'chat', // "friend joined": say hello
};

/**
 * Returns [screenName, params] for a notification, or null when there is
 * nowhere sensible to go (e.g. "you were removed from the group").
 *
 * Accepts a stored notification ({ type, group, entityId, ... }) or the flat
 * shape a push carries ({ type, groupId, entityId, conversationId, ... }).
 *
 * The ids become screen params and from there API paths, and a push can be
 * sent by anyone who has this phone's push token (until push security is on
 * in Expo), so an id that is not a server id is treated as absent.
 */
export const routeForNotification = (notification = {}) => {
  const { type } = notification;
  const entityId = serverIdOrNull(notification.entityId);
  const conversationId = serverIdOrNull(notification.conversationId);
  const groupId = serverIdOrNull(notification.group?._id ?? notification.group ?? notification.groupId);

  if (type === 'dm' && conversationId) return ['DirectChat', { conversationId }];
  // Expenses get the summary screen first; it links on to the full expense.
  if (type === 'expense' && entityId) return ['NotificationDetail', { notification }];
  if (type === 'task' && entityId) return ['TaskDetail', { taskId: entityId }];
  // A reminder that was set for a task opens that task.
  if (type === 'reminder' && entityId) return ['TaskDetail', { taskId: entityId }];
  // An admin answered, or moved on, a report the person sent: open it.
  if (type === 'support' && entityId) return ['ReportDetail', { reportId: entityId }];
  // Just me: a budget nearly used up opens the budgets; the 1st-of-the-month
  // summary opens My spending on the month it is about.
  if (type === 'budget') return ['Budgets'];
  if (type === 'spending_summary') {
    const month = /^\d{4}-\d{2}$/.test(String(notification.month ?? '')) ? notification.month : undefined;
    return ['MainTabs', { screen: 'Expenses', params: { tab: 'mine', ...(month ? { month } : {}) } }];
  }
  if (groupId) return ['GroupChat', { groupId, initialTab: GROUP_TAB[type] ?? 'chat' }];
  // A personal reminder belongs to no group: it lives in the list of all of mine.
  if (type === 'reminder') return ['Reminders'];
  return null;
};
