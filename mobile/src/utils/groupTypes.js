// Every kind of group, in the order the Groups tab shows them. Types the
// server does not know yet (work, family, study, habits) simply have no groups
// until it does, so their tabs stay hidden.
export const GROUP_TYPES_META = [
  { key: 'trip', label: 'Trips', icon: 'airplane', color: '#17E695' },
  { key: 'home', label: 'Home', icon: 'home', color: '#4A7DF7' },
  { key: 'work', label: 'Work', icon: 'briefcase', color: '#A78BFA' },
  { key: 'family', label: 'Family', icon: 'heart-circle', color: '#FB7185' },
  { key: 'couple', label: 'Couple', icon: 'heart', color: '#F472B6' },
  { key: 'event', label: 'Events', icon: 'calendar', color: '#F59E0B' },
  { key: 'study', label: 'Study', icon: 'school', color: '#38BDF8' },
  { key: 'habits', label: 'Habits', icon: 'flame', color: '#F97316' },
  { key: 'other', label: 'Other', icon: 'grid', color: '#8A97A6' },
];

const BY_KEY = Object.fromEntries(GROUP_TYPES_META.map((t) => [t.key, t]));

export const groupTypeMeta = (type) => BY_KEY[type] ?? BY_KEY.other;
