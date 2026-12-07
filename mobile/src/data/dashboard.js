// Static dashboard content. Balances, trips, tasks and expenses come from GET /home.

// Four tiles on Home. Each opens something different: Create Group starts at
// "What is this group for?", Plan a Trip skips that (it is a trip), Add
// Expense asks Just me or which group.
export const quickActions = [
  { key: 'create-group', icon: 'people-outline', label: 'Create Group', tint: '#22C55E' },
  { key: 'add-expense', icon: 'receipt-outline', label: 'Add Expense', tint: '#F5B544' },
  { key: 'plan-trip', icon: 'airplane-outline', label: 'Plan a Trip', tint: '#F97362' },
  { key: 'invite-friend', icon: 'person-add-outline', label: 'Invite Friend', tint: '#8B5CF6' },
];
