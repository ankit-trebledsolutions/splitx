// Profile fields the backend user model does not carry yet. Merged over the
// real logged-in user so the screen matches the design while still showing the
// authenticated name/email when they exist.
// Empty: what a person has not filled in shows as not added, never as someone
// else's sample details.
export const profileDefaults = {
  name: '',
  username: '',
  email: '',
  phone: '',
  tagline: '',
  bio: '',
};

export const NOT_ADDED = 'Not added';

// Filled (solid) glyphs in teal, per the design.
export const accountSettings = [
  {
    key: 'email',
    icon: 'mail',
    label: 'Email',
    valueFrom: 'email',
  },
  {
    key: 'phone',
    icon: 'call',
    label: 'Phone',
    valueFrom: 'phone',
  },
  {
    key: 'notifications',
    icon: 'notifications',
    label: 'Notifications',
    value: 'Push, Email & SMS',
    screen: 'Notifications',
  },
  {
    // Dark, light or the phone's setting. The value is the current choice and
    // the row opens the Appearance sheet (ProfileScreen), not a screen.
    key: 'appearance',
    icon: 'contrast',
    label: 'Appearance',
    value: 'Dark',
  },
  {
    // ₹, $, € or £, set from where the phone is until the person picks one.
    // Opens the Currency sheet (ProfileScreen); the value is the current one.
    key: 'currency',
    icon: 'cash',
    label: 'Currency',
    value: 'Indian Rupee (₹)',
  },
  {
    // The value is the balance once it has loaded (ProfileScreen).
    key: 'wallet',
    icon: 'wallet',
    label: 'Wallet',
    value: 'Credits and history',
    screen: 'Wallet',
  },
];

export const helpSupport = [
  {
    // Replays the guided tour (handled in ProfileScreen, not a screen of its own).
    key: 'tour',
    icon: 'compass',
    label: 'App tour',
    value: 'See how Daizo works, again',
    action: 'tour',
  },
  {
    key: 'faq',
    icon: 'help-circle',
    label: 'FAQ',
    value: 'Frequently asked questions',
    screen: 'Faq',
  },
  {
    key: 'report',
    icon: 'bug',
    label: 'Report a Problem',
    value: 'Bugs, ideas and account trouble',
    screen: 'ReportProblem',
  },
  {
    key: 'contact',
    icon: 'mail',
    label: 'Contact Us',
    value: 'Get in touch with support',
    screen: 'ContactUs',
  },
  {
    key: 'privacy',
    icon: 'shield-checkmark',
    label: 'Privacy Policy',
    value: 'What we collect and why',
    screen: 'PrivacyPolicy',
  },
  {
    key: 'terms',
    icon: 'document-text',
    label: 'Terms of Service',
    value: 'The rules for using Daizo',
    screen: 'TermsOfService',
  },
];
