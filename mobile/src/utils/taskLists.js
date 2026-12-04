/**
 * The Tasks module's fixed knowledge: what each list is called, which lists
 * each kind of group can have, the aisles of a grocery list, and the starter
 * items a new group begins with (Tasks module spec, Dec 2026, sections 3-5).
 *
 * List and section keys are what the server stores. The server takes any key,
 * so one this build has never heard of still gets a readable name.
 */

export const DEFAULT_LIST = 'todo';

// `label` is the tab's name; `setupLabel` and `hint` are how step 2 of Create
// group offers the list.
const LISTS = {
  todo: { label: 'To-dos', emoji: '\u{1F4DD}', icon: 'checkbox-outline', setupLabel: 'General to-dos', hint: 'Anything else' },
  grocery: { label: 'Groceries', emoji: '\u{1F6D2}', icon: 'cart-outline', setupLabel: 'Grocery list', hint: 'Starts with milk, bread, eggs...' },
  chore: { label: 'Chores', emoji: '\u{1F9F9}', icon: 'sparkles-outline', setupLabel: 'Chores rotation', hint: 'Trash, dishes, cleaning. See whose turn it is' },
  bill: { label: 'Bills', emoji: '\u{1F4A1}', icon: 'receipt-outline', setupLabel: 'Bills and rent', hint: 'Rings everyone on the due date' },
  repair: { label: 'Repairs', emoji: '\u{1F527}', icon: 'construct-outline', setupLabel: 'Repairs', hint: 'Plumber, AC service, Wi-Fi' },
  plant_pet: { label: 'Plants and pets', emoji: '\u{1F331}', icon: 'leaf-outline', setupLabel: 'Plants and pets', hint: 'Water, feed, vet visits' },
  before_trip: { label: 'Before we go', emoji: '\u2705', icon: 'clipboard-outline', hint: 'Bookings and papers' },
  packing: { label: 'Packing', emoji: '\u{1F392}', icon: 'briefcase-outline', hint: 'What to bring, and who brings it' },
  on_trip: { label: 'On the trip', emoji: '\u{1F4CD}', icon: 'map-outline', hint: 'Things to do once you are there' },
  work: { label: 'Work', emoji: '\u{1F4BC}', icon: 'albums-outline', hint: 'A board of cards' },
};

// "plant_pet" -> "Plant pet", for a key from a newer build.
const readable = (key) => {
  const words = String(key ?? '').replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Tasks';
};

export const listMeta = (key) => {
  const known = LISTS[key];
  const label = known?.label ?? readable(key);
  return {
    key,
    label,
    setupLabel: known?.setupLabel ?? label,
    emoji: known?.emoji ?? '\u{1F4CB}',
    icon: known?.icon ?? 'list-outline',
    hint: known?.hint ?? '',
  };
};

/**
 * Which lists a kind of group can have, in tab order. `on` is whether the
 * list starts switched on in step 2 of Create group. `fixed` types skip that
 * step: their lists are not a choice.
 */
const TYPE_LISTS = {
  home: {
    lists: [
      { key: 'grocery', on: true },
      { key: 'chore', on: true },
      { key: 'bill', on: true },
      { key: 'repair', on: false },
      { key: 'plant_pet', on: false },
      { key: 'todo', on: true },
    ],
  },
  trip: { fixed: true, lists: [{ key: 'before_trip', on: true }, { key: 'packing', on: true }, { key: 'on_trip', on: true }] },
  work: { fixed: true, lists: [{ key: 'work', on: true }] },
};
const PLAIN = { fixed: true, lists: [{ key: DEFAULT_LIST, on: true }] };

export const listsForType = (groupType) => TYPE_LISTS[groupType] ?? PLAIN;

// Every list a group could switch on later from its settings.
export const ALL_LIST_KEYS = Object.keys(LISTS);

// The lists this build draws in its own way; the rest use the plain layout.
export const listLayout = (key) => {
  if (key === 'grocery') return 'grocery';
  if (key === 'packing') return 'packing';
  if (key === 'work') return 'board';
  if (key === 'chore') return 'chores';
  return 'plain';
};

// ---- Sections ----------------------------------------------------------------

export const GROCERY_SECTIONS = [
  { key: 'dairy', label: 'Dairy' },
  { key: 'vegetables', label: 'Fruit and veg' },
  { key: 'staples', label: 'Staples' },
  { key: 'snacks', label: 'Snacks and drinks' },
  { key: 'household', label: 'Home' },
  { key: 'other', label: 'Other' },
];

export const PACKING_SECTIONS = [
  { key: 'shared', label: 'Shared things' },
  { key: 'personal', label: 'Personal things' },
];

const SECTION_LABELS = Object.fromEntries(
  [...GROCERY_SECTIONS, ...PACKING_SECTIONS].map((section) => [section.key, section.label])
);
export const sectionLabel = (key) => SECTION_LABELS[key] ?? readable(key || 'other');

export const STAGES = [
  { key: 'todo', label: 'To do' },
  { key: 'doing', label: 'In progress' },
  { key: 'done', label: 'Done' },
];

export const TIMER_PRESETS = [5, 15, 25, 45, 60];
// "25 min", "1 hour", "1 h 30 min"
export const minutesLabel = (minutes) => {
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? '' : 's'}`;
  if (minutes > 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${minutes} min`;
};

// ---- Starter items -----------------------------------------------------------

const item = (title, extra = {}) => ({ title, ...extra });

// The first of next month at 10 in the morning: when rent is due.
const firstOfNextMonth = () => {
  const date = new Date();
  date.setMonth(date.getMonth() + 1, 1);
  date.setHours(10, 0, 0, 0);
  return date.toISOString();
};

const BY_LIST = {
  grocery: () => [
    item('Milk', { quantity: '2 L', section: 'dairy' }),
    item('Bread', { quantity: '1', section: 'staples' }),
    item('Eggs', { quantity: '12', section: 'dairy' }),
    item('Onions', { quantity: '1 kg', section: 'vegetables' }),
    item('Tomatoes', { quantity: '1 kg', section: 'vegetables' }),
    item('Rice', { quantity: '5 kg', section: 'staples' }),
    item('Dishwash liquid', { quantity: '1', section: 'household' }),
  ],
  chore: () => [
    item('Take out the trash'),
    item('Clean the kitchen'),
    item('Water the plants'),
    item('Weekly bathroom clean'),
  ],
  bill: () => [item('Rent', { dueAt: firstOfNextMonth() }), item('Electricity'), item('Wi-Fi'), item('Maid salary')],
  repair: () => [],
  plant_pet: () => [item('Water the plants'), item('Pet food')],
  before_trip: () => [
    item('Book flights'),
    item('Book stay'),
    item('Check passports / IDs'),
    item('Travel insurance'),
    item('Share the itinerary'),
  ],
  packing: () => [
    ...['Speaker', 'First aid kit', 'Power bank', 'Snacks'].map((title) => item(title, { section: 'shared' })),
    ...['Clothes', 'Charger', 'Toiletries', 'Sunscreen', 'Medicines'].map((title) =>
      item(title, { section: 'personal' })
    ),
  ],
  on_trip: () => [],
  work: () =>
    ['Weekly team sync', "Share this week's priorities", 'Update the tracker'].map((title) =>
      item(title, { stage: 'todo' })
    ),
};

// Kinds of group with one plain list: their starters all go on it.
const BY_TYPE = {
  event: ['Book venue', 'Send invites', 'Order cake', 'Decor', 'Return gifts'],
  family: ["Parents' medicines", 'Doctor visits', 'Insurance renewal', 'Birthdays'],
  couple: ['Anniversary', 'Date night every Friday', 'Trip fund'],
  study: ['Exam countdown', 'Revise chapter 1 to 5', 'Submit project'],
  habits: ['10k steps', 'Gym', '2 L water', 'No sugar'],
};

/**
 * What a new group starts with, as createTask payloads, for the lists that
 * were switched on. `quiet` keeps them out of the chat and the notifications.
 */
export const starterTasks = (groupType, lists) => {
  const tasks = [];
  for (const list of lists) {
    const fromList = BY_LIST[list]?.() ?? [];
    for (const task of fromList) tasks.push({ ...task, list });
  }
  if (lists.includes(DEFAULT_LIST) && BY_TYPE[groupType]) {
    for (const title of BY_TYPE[groupType]) tasks.push({ title, list: DEFAULT_LIST });
  }
  // No date was picked for these: a made-up one would show them as due.
  return tasks.map((task) => ({ priority: 'med', dueAt: null, ...task, quiet: true }));
};

// ---- Small helpers the screens share -----------------------------------------

export const listOf = (task) => task?.list || DEFAULT_LIST;

/**
 * The tabs of a group's Tasks screen: its lists, then any list that still
 * holds tasks without being one of them (a task made by an older app, or from
 * the chat, lands on "To-dos"), so no task is ever out of sight.
 */
export const tabsFor = (group, tasks = []) => {
  const lists = group?.lists?.length ? [...group.lists] : [DEFAULT_LIST];
  for (const task of tasks) {
    const key = listOf(task);
    if (!lists.includes(key)) lists.push(key);
  }
  return lists;
};

// The trip's countdown card: a big figure and the words beside it.
// "12 / days to go", "1 / day to go", "0 / days to go", "Day 3 / of 5", then
// nothing big once it is over. Null without a start date.
export const tripCountdown = (startDate, totalDays, now = new Date()) => {
  if (!startDate) return null;
  const dayMs = 24 * 60 * 60 * 1000;
  const start = new Date(startDate);
  const startDay = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((startDay - today) / dayMs);
  if (days > 1) return { big: String(days), label: 'days to go' };
  if (days === 1) return { big: '1', label: 'day to go' };
  if (days === 0) return { big: '0', label: 'days to go: it starts today' };
  const day = 1 - days;
  if (totalDays && day <= totalDays) return { big: String(day), label: `day ${day} of ${totalDays}` };
  return { big: '', label: 'The trip is over' };
};

// Shopping and packing items come and go quickly: no chat card, no prompts.
export const isQuietList = (key) => ['grocery', 'packing'].includes(listLayout(key));

// What the add button says on each list.
export const addLabel = (key) => (key === 'chore' ? 'Chore' : key === 'bill' ? 'Bill' : listLayout(key) === 'packing' ? 'Item' : 'Task');
