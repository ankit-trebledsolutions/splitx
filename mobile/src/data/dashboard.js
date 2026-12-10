// Static dashboard content. Balances, trips, tasks and expenses come from GET /home.

// Home's four quick actions. All but Create group first ask "Who is this
// for?" (Just me, or a group) and then open that one's own add screen.
export const quickActions = [
  { key: 'group', icon: 'people-outline', label: 'Create group', tint: '#22C55E' },
  { key: 'task', icon: 'checkbox-outline', label: 'Add task', tint: '#F59E0B' },
  { key: 'expense', icon: 'receipt-outline', label: 'Add expense', tint: '#4A7DF7' },
  { key: 'reminder', icon: 'alarm-outline', label: 'Add reminder', tint: '#F97362' },
];
