/**
 * The Tasks module's fixed knowledge: what each list is called, which lists
 * each kind of group can have, the aisles of a grocery list, and the starter
 * items a new group begins with (Tasks module spec, Dec 2026, sections 3-5).
 *
 * List and section keys are what the server stores. The server takes any key,
 * so one this build has never heard of still gets a readable name.
 */

export const DEFAULT_LIST = 'todo';

const LISTS = {
  todo: { label: 'To-dos', icon: 'checkbox-outline', hint: 'Anything else that needs doing' },
  grocery: { label: 'Groceries', icon: 'cart-outline', hint: 'One shared shopping list' },
  chore: { label: 'Chores', icon: 'sparkles-outline', hint: 'Who does what around the house' },
  bill: { label: 'Bills', icon: 'receipt-outline', hint: 'Rent, electricity, Wi-Fi' },
  repair: { label: 'Repairs', icon: 'construct-outline', hint: 'Leaking tap? Add it here' },
  plant_pet: { label: 'Plants and pets', icon: 'leaf-outline', hint: 'Watering and feeding' },
  before_trip: { label: 'Before we go', icon: 'clipboard-outline', hint: 'Bookings and papers' },
  packing: { label: 'Packing', icon: 'briefcase-outline', hint: 'What to bring, and who brings it' },
  on_trip: { label: 'On the trip', icon: 'map-outline', hint: 'Things to do once you are there' },
  work: { label: 'Work', icon: 'albums-outline', hint: 'A board of cards' },
};

// "plant_pet" -> "Plant pet", for a key from a newer build.
const readable = (key) => {
  const words = String(key ?? '').replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Tasks';
};

export const listMeta = (key) => {
  const known = LISTS[key];
  return { key, label: known?.label ?? readable(key), icon: known?.icon ?? 'list-outline', hint: known?.hint ?? '' };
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
      { key: 'todo', on: false },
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
  return 'plain';
};

// ---- Sections ----------------------------------------------------------------

export const GROCERY_SECTIONS = [
  { key: 'vegetables', label: 'Fruit and vegetables' },
  { key: 'dairy', label: 'Dairy and eggs' },
  { key: 'staples', label: 'Staples' },
  { key: 'snacks', label: 'Snacks and drinks' },
  { key: 'household', label: 'Household' },
  { key: 'other', label: 'Other' },
];

export const PACKING_SECTIONS = [
  { key: 'shared', label: 'Shared: one of us brings it' },
  { key: 'personal', label: 'Personal: everyone packs their own' },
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

export const TIMER_PRESETS = [15, 25, 45, 60];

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

// "12 days to go", "Starts tomorrow", "Day 3 of 5". Null without a start date.
export const tripCountdown = (startDate, totalDays, now = new Date()) => {
  if (!startDate) return null;
  const dayMs = 24 * 60 * 60 * 1000;
  const start = new Date(startDate);
  const startDay = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((startDay - today) / dayMs);
  if (days > 1) return `${days} days to go`;
  if (days === 1) return 'Starts tomorrow';
  if (days === 0) return 'Starts today';
  const day = 1 - days;
  if (totalDays && day <= totalDays) return `Day ${day} of ${totalDays}`;
  return 'Trip is over';
};

// Shopping and packing items come and go quickly: no chat card, no prompts.
export const isQuietList = (key) => ['grocery', 'packing'].includes(listLayout(key));
