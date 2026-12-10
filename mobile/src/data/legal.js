// The two documents linked from sign-up ("I agree to the Terms of Service and
// Privacy Policy") and from Profile. Shown by screens/PrivacyPolicyScreen.js.
//
// These are plain-language working texts that describe what the app does
// today. They are not a lawyer's work: before a public store release have them
// reviewed, and fill in the company's legal name and address (COMPANY below is
// only the product name) and the governing law in Terms section 13.

const COMPANY = 'Daizo';
const SUPPORT_EMAIL = 'support@daizo.app';
const PRIVACY_EMAIL = 'privacy@daizo.app';

export const LEGAL_UPDATED = '9 December 2026';

const terms = {
  title: 'Terms of Service',
  intro:
    `These Terms are the agreement between you and ${COMPANY} ("we", "us") for using the Daizo app. ` +
    'By creating an account or using the app you agree to them. If you do not agree, please do not use Daizo.',
  sections: [
    {
      title: '1. What Daizo is',
      body:
        'Daizo helps groups of people organise things together: shared expenses and balances, group chat, ' +
        'voice and video calls, tasks and lists, reminders, trip plans, and shared photos.\n\n' +
        'Daizo keeps a record of who paid and who owes whom. It is not a bank, a wallet for real money or a ' +
        'payment service. Daizo does not move money between people; you settle up with each other outside the app.',
    },
    {
      title: '2. Who can use it',
      body:
        'You must be at least 13 years old, or the minimum age required in your country to use online ' +
        'services without a parent\'s consent, whichever is higher. If you use Daizo for a business or another ' +
        'person, you confirm you are allowed to accept these Terms for them.',
    },
    {
      title: '3. Your account',
      body:
        'Give correct information when you sign up and keep it up to date. Keep your password and sign-in ' +
        'codes to yourself: you are responsible for what happens in your account. Tell us at once at ' +
        `${SUPPORT_EMAIL} if you think someone else has used it. One person, one account; do not create ` +
        'accounts by automated means.',
    },
    {
      title: '4. Groups and other members',
      body:
        'What you add to a group (expenses, messages, photos, tasks, reminders, plans) can be seen by the ' +
        'members of that group. Group admins can add and remove members and change group settings. ' +
        'Only add people who want to be there, and only share an invite link with people you mean to invite: ' +
        'anyone with a valid link can ask to join.',
    },
    {
      title: '5. Your content',
      body:
        'You keep the rights to what you post. You give us permission to store, copy, resize and show it as ' +
        'needed to run the app for you and your groups (for example to show a photo to the other members, ' +
        'or make a smaller preview of it). This permission ends when the content is deleted, except for ' +
        'copies kept for a short time in backups.\n\n' +
        'You are responsible for what you post and confirm you have the right to share it, including the ' +
        'right to share photos of other people.',
    },
    {
      title: '6. Rules of use',
      body:
        'Do not use Daizo to:\n' +
        '•  break the law or help others to do so;\n' +
        '•  harass, threaten, bully or impersonate anyone;\n' +
        '•  post content that is sexual involving minors, hateful, violent or that infringes someone else\'s rights;\n' +
        '•  send spam or unwanted invitations;\n' +
        '•  record false expenses to mislead other members;\n' +
        '•  upload viruses, try to break into the service, overload it or get around its limits;\n' +
        '•  copy, resell or reverse engineer the app, except where the law allows it.\n\n' +
        'We may remove content or suspend an account that breaks these rules.',
    },
    {
      title: '7. Expenses and balances',
      body:
        'Balances are worked out from what members enter. We do not check that an expense is real or that ' +
        'an amount is right, and we are not a party to any debt between members. "Simplify debts" and ' +
        'similar tools only suggest a shorter way to settle; whether and how you pay each other is up to you. ' +
        'Please check the figures before you rely on them.',
    },
    {
      title: '8. Credits',
      body:
        'Some features (such as longer group calls or AI trip planning) may use credits. Credits are a ' +
        'usage allowance inside Daizo. They are not money, cannot be exchanged for cash or passed to another ' +
        'person, and have no value outside the app. Free credits may expire or change. If paid credits are ' +
        'offered, the price and any refund rules are shown before you buy and the purchase is handled by the ' +
        'app store you use.',
    },
    {
      title: '9. Calls, reminders and notifications',
      body:
        'Calls, reminders, alarms and notifications depend on your phone, its settings, your network and ' +
        'services run by others (such as Apple and Google). They can be late or fail to arrive. Do not rely ' +
        'on Daizo for emergencies or for anything where a missed alert could cause harm. Daizo cannot be ' +
        'used to call emergency services.',
    },
    {
      title: '10. AI and suggestions',
      body:
        'Trip plans made by AI, place suggestions and similar content are generated automatically and can be ' +
        'wrong, out of date or unsuitable. Check opening times, prices, distances and safety yourself before ' +
        'you act on them.',
    },
    {
      title: '11. Changes and availability',
      body:
        'We keep improving Daizo, so features may be added, changed or removed, and the service may be ' +
        'unavailable from time to time for maintenance or reasons outside our control. Some updates are ' +
        'required: an old version of the app may stop working until you update it.',
    },
    {
      title: '12. Ending your use',
      body:
        `You can stop using Daizo at any time and delete your account from Profile → Delete account, or by writing to ${SUPPORT_EMAIL}. ` +
        'We may suspend or close an account that breaks these Terms, harms other people or the service, or ' +
        'where the law requires it. Records you added to a group (for example an expense that other members ' +
        'rely on) may stay visible to that group after you leave, without your profile details where possible.',
    },
    {
      title: '13. Liability',
      body:
        'Daizo is provided "as is". To the extent the law allows, we give no warranty that it will be ' +
        'error-free or always available, and we are not liable for indirect or consequential loss, for loss ' +
        'of data, or for disputes between members about money or content. Nothing in these Terms limits ' +
        'rights that the law of your country says cannot be limited.',
    },
    {
      title: '14. Changes to these Terms',
      body:
        'We may update these Terms. If a change is important we will tell you in the app or by email before ' +
        'it takes effect. If you keep using Daizo after that date, you accept the new Terms.',
    },
    {
      title: '15. Contact',
      body: `Questions about these Terms: ${SUPPORT_EMAIL}, or Profile → Contact Us in the app.`,
    },
  ],
};

const privacy = {
  title: 'Privacy Policy',
  intro:
    `This policy explains what information ${COMPANY} ("we", "us") collects when you use the Daizo app, ` +
    'why we collect it, who we share it with and the choices you have.',
  sections: [
    {
      title: '1. Information you give us',
      body:
        '•  Account: your name, email address, username, password (stored only in a scrambled form), and, ' +
        'if you add them, your phone number and profile photo. If you sign in with Google or Apple we ' +
        'receive your name, email and profile picture from them.\n' +
        '•  Group content: groups you create or join, expenses and payments you record, messages, photos, ' +
        'videos, voice notes and files you send, tasks and lists, reminders, trip plans, stays and places.\n' +
        '•  Support: what you write when you report a problem or contact us.',
    },
    {
      title: '2. Information collected automatically',
      body:
        '•  Device and app: phone model, operating system, app version, language and time zone.\n' +
        '•  Push token: an address that lets us send notifications to your phone.\n' +
        '•  Usage and security logs: sign-in times, your IP address and basic records of requests, used to ' +
        'keep the service secure and to fix problems.\n\n' +
        'Daizo does not show advertising and does not use advertising trackers.',
    },
    {
      title: '3. Phone permissions',
      body:
        'Daizo asks for a permission only when a feature needs it, and you can refuse or switch it off later ' +
        'in your phone\'s settings:\n' +
        '•  Camera and microphone: group calls, taking photos and recording voice notes and Tell Daizo voice commands.\n' +
        '•  Photos and media: choosing pictures and videos to share, and saving group photos to your phone.\n' +
        '•  Contacts: showing your contacts so you can pick who to invite. Your address book is read on your ' +
        'phone and is not uploaded.\n' +
        '•  Notifications and alarms: message alerts, incoming calls and reminders that ring.',
    },
    {
      title: '4. Finding your photos by face',
      body:
        'In a group gallery you can choose to find the photos a person appears in. To make this work, Daizo ' +
        'calculates a numeric "fingerprint" of the faces in photos uploaded to that group. Fingerprints are ' +
        'processed on our own server, are used only to match photos inside the same group, are never used ' +
        'to identify people across groups or shared with anyone, and are deleted when the photo is deleted. ' +
        'If you do not want this, do not upload photos to a group gallery, or ask us to remove them.',
    },
    {
      title: '5. How we use information',
      body:
        'We use your information to:\n' +
        '•  run the app: sign you in, show your groups, work out balances, deliver messages, calls, ' +
        'notifications and reminders;\n' +
        '•  send service emails such as sign-up codes and password resets;\n' +
        '•  keep Daizo safe, prevent abuse and fix faults;\n' +
        '•  answer your support requests;\n' +
        '•  understand in general how features are used so we can improve them.\n\n' +
        'We do not sell your personal information and do not use your content for advertising.',
    },
    {
      title: '6. Who can see your information',
      body:
        '•  Members of a group see what is posted in that group, and your name, username and profile photo.\n' +
        '•  People you invite see your name and the group\'s name on the invitation.\n' +
        '•  Our team sees account details and group content only when needed to run the service, deal with ' +
        'a report or meet a legal duty.',
    },
    {
      title: '7. Companies that help us run Daizo',
      body:
        'We share only what each of these needs to do its job for us:\n' +
        '•  Hosting and database (Hostinger, MongoDB Atlas): store the service and its data.\n' +
        '•  File storage (Cloudflare): stores photos, videos and voice notes.\n' +
        '•  Calls (Stream): carries voice and video calls. Calls are not recorded by Daizo.\n' +
        '•  Notifications (Expo, Google Firebase, Apple): deliver alerts to your phone.\n' +
        '•  Email (Resend): sends codes and account emails.\n' +
        '•  SMS (MSG91): sends your one-time sign-in code if you sign in with a phone number.\n' +
        '•  Sign-in (Google, Apple): if you choose to sign in with them.\n' +
        '•  AI trip planning (OpenAI): receives the trip details you enter (such as destination, dates and ' +
        'preferences) when you ask for a plan.\n' +
        '•  Tell Daizo voice commands (OpenAI): receives the recording or text of a command you give, to turn it ' +
        'into a reminder, task, list item or expense for you to confirm. Recordings are not kept after they are processed.\n' +
        '•  Places (Geoapify): receives the place or area you search for.\n\n' +
        'These companies may process data in countries other than your own. We may also disclose ' +
        'information if the law requires it or to protect people\'s safety.',
    },
    {
      title: '8. How long we keep it',
      body:
        'We keep your information while your account is open. When you delete something it is removed from ' +
        'the app, and from backups within a reasonable time. When your account is deleted we delete or ' +
        'anonymise your personal details; records that other group members rely on, such as a shared expense, ' +
        'may be kept without your profile details. Backups are cleared within 30 days and security logs are kept for up to 90 days.',
    },
    {
      title: '9. Keeping it safe',
      body:
        'Data is encrypted in transit, passwords are stored in a scrambled form, files are kept in private ' +
        'storage and access to our systems is restricted. No service can promise perfect security; please use ' +
        'a strong password and tell us if you notice anything suspicious.',
    },
    {
      title: '10. Your choices and rights',
      body:
        'You can view and change your profile in the app, leave a group, delete content you posted and switch ' +
        'permissions and notifications off on your phone. You can ask us for a copy of your personal ' +
        `information or to correct it by writing to ${PRIVACY_EMAIL}. You can delete your account at any time from ` +
        'Profile → Delete account in the app; it is deleted within 30 days. Depending on ' +
        'where you live you may have further rights under your local data protection law, including the right ' +
        'to complain to your data protection authority.',
    },
    {
      title: '11. Children',
      body:
        'Daizo is not meant for children under 13. If you believe a child has given us personal information, ' +
        'contact us and we will delete it.',
    },
    {
      title: '12. Changes to this policy',
      body:
        'We may update this policy as the app changes. We will show the new date here and, for important ' +
        'changes, tell you in the app or by email.',
    },
    {
      title: '13. Contact',
      body: `Privacy questions and requests: ${PRIVACY_EMAIL}. General support: ${SUPPORT_EMAIL}.`,
    },
  ],
};

export const LEGAL_DOCS = { terms, privacy };
