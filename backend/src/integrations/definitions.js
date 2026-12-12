const env = require('../config/env');

/**
 * The outside services Splix depends on, as the admin panel presents them
 * (General Settings > Third-Party APIs): what each one is for, how to get its
 * keys, and which values it needs.
 *
 * Every value has two possible sources. `fromEnv` is what the server was set
 * up with; a value saved in the panel is laid over it. Nothing here is ever
 * copied into the database — the panel stores only what an admin typed.
 *
 * A service is listed because some code reads it (integrations/store.js).
 * Adding an entry makes it appear in the panel; it does nothing until a
 * service asks the store for it.
 *
 * Field types:
 *   secret  stored encrypted, never sent back to the panel
 *   text    stored and shown as it is
 *   number  a whole number between `min` and `max`
 */

// The steps are written for somebody who has never seen the provider's site.
// Each names the page to open rather than where a button sits: providers move
// their buttons far more often than they rename their pages.
const INTEGRATIONS = [
  {
    key: 'resend',
    name: 'Resend',
    purpose: 'Sends every email: sign-up codes, password reset codes, the welcome email.',
    steps: [
      {
        title: 'Create a Resend account',
        body: 'Sign up with a work email address. The free plan is enough to start with.',
        link: { label: 'Open Resend', url: 'https://resend.com/signup' },
      },
      {
        title: 'Add and verify your domain',
        body: 'Open Domains, choose Add Domain and enter the domain your emails should come from, for example splix.app. Resend lists a few DNS records: add them where your domain is managed, then press Verify. This can take a few minutes. Until a domain is verified, emails only reach your own inbox.',
        link: { label: 'Open Domains', url: 'https://resend.com/domains' },
      },
      {
        title: 'Create an API key',
        body: 'Open API Keys and choose Create API Key. Name it after this server, for example "Splix server". Copy the key straight away: Resend shows it once. It starts with re_.',
        link: { label: 'Open API Keys', url: 'https://resend.com/api-keys' },
      },
      {
        title: 'Paste the key and the sender address here',
        body: 'The sender address must end in the domain you verified in step 2.',
      },
    ],
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        type: 'secret',
        placeholder: 're_...',
        pattern: /^re_[A-Za-z0-9_-]{8,}$/,
        patternHint: 'A Resend key starts with re_',
        fromEnv: () => env.email.resendApiKey,
      },
      {
        key: 'from',
        label: 'Sender address',
        type: 'text',
        placeholder: 'Splix <noreply@yourdomain.com>',
        // Either a bare address, or a name followed by the address in < >.
        pattern: /^(?:[^<>@\r\n]{1,60}\s<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/,
        patternHint: 'Write it as Splix <noreply@yourdomain.com>',
        fromEnv: () => env.email.from,
      },
    ],
  },
  {
    key: 'openai',
    name: 'OpenAI',
    purpose:
      'Writes the AI trip plans, understands Tell Daizo voice and typed commands, and reads bill photos (bill scan). Without a key the rest of the app keeps working and these three say they are unavailable.',
    steps: [
      {
        title: 'Create an OpenAI platform account',
        body: 'This is the developer platform, which is separate from a ChatGPT subscription.',
        link: { label: 'Open OpenAI', url: 'https://platform.openai.com/signup' },
      },
      {
        title: 'Add credit',
        body: 'Open Billing and add a payment method or some credit. With no credit OpenAI refuses every request and the planner switches itself off. Set a monthly spending limit while you are there.',
        link: { label: 'Open Billing', url: 'https://platform.openai.com/settings/organization/billing/overview' },
      },
      {
        title: 'Create an API key',
        body: 'Open API keys and choose Create new secret key. Name it after this server. Copy the key straight away: OpenAI shows it once. It starts with sk-.',
        link: { label: 'Open API keys', url: 'https://platform.openai.com/api-keys' },
      },
      {
        title: 'Paste the key here and set the limits',
        body: 'The limits decide how many paid plans, Tell Daizo commands and bill scans can be made in a day. They are your protection against a surprise bill.',
      },
    ],
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        type: 'secret',
        placeholder: 'sk-...',
        pattern: /^sk-[A-Za-z0-9_-]{16,}$/,
        patternHint: 'An OpenAI key starts with sk-',
        fromEnv: () => env.openai.apiKey,
      },
      {
        key: 'model',
        label: 'Model',
        type: 'text',
        placeholder: 'gpt-5.6-luna',
        pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{1,79}$/,
        patternHint: 'Use the model name exactly as OpenAI writes it',
        help: 'The model that writes the plan.',
        fromEnv: () => env.openai.model,
      },
      {
        key: 'fallbackModel',
        label: 'Fallback model',
        type: 'text',
        placeholder: 'gpt-5.4-mini',
        pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{1,79}$/,
        patternHint: 'Use the model name exactly as OpenAI writes it',
        help: 'Tried once if OpenAI says the model above does not exist for this key.',
        fromEnv: () => env.openai.fallbackModel,
      },
      {
        key: 'userDailyCap',
        label: 'Plans per person, per day',
        type: 'number',
        min: 0,
        max: 1000,
        fromEnv: () => env.openai.userDailyCap,
      },
      {
        key: 'groupDailyCap',
        label: 'Plans per group, per day',
        type: 'number',
        min: 0,
        max: 1000,
        fromEnv: () => env.openai.groupDailyCap,
      },
      {
        key: 'globalDailyCap',
        label: 'Plans for everyone, per day',
        type: 'number',
        min: 0,
        max: 100000,
        fromEnv: () => env.openai.globalDailyCap,
      },
      {
        key: 'assistantModel',
        label: 'Tell Daizo and bill scan model',
        type: 'text',
        placeholder: 'gpt-6.1-terra',
        pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{1,79}$/,
        patternHint: 'Use the model name exactly as OpenAI writes it',
        help: 'Understands Tell Daizo commands and reads bill photos.',
        fromEnv: () => env.openai.assistantModel,
      },
      {
        key: 'assistantEffort',
        label: 'Tell Daizo thinking',
        type: 'text',
        placeholder: 'none',
        pattern: /^(none|low|medium)$/,
        patternHint: 'Write none, low or medium',
        help: 'How much the model thinks before it answers a Tell Daizo command. none answers fastest. low and medium think first, which is slower but may help with unusual commands. The bill scan is not affected.',
        fromEnv: () => env.openai.assistantEffort,
      },
      {
        key: 'transcribeModel',
        label: 'Speech to text model',
        type: 'text',
        placeholder: 'gpt-transcribe',
        pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{1,79}$/,
        patternHint: 'Use the model name exactly as OpenAI writes it',
        help: 'Turns Tell Daizo recordings into text.',
        fromEnv: () => env.openai.transcribeModel,
      },
      {
        key: 'assistantFreePerDay',
        label: 'Free Tell Daizo commands per person, per day',
        type: 'number',
        min: 0,
        max: 10000,
        help: 'Free before credits are charged (Wallet price "Tell Daizo"). 0 = every command is paid from the monthly credits. When the Wallet price is 0, every command is free.',
        fromEnv: () => env.openai.assistantFreePerDay,
      },
      {
        key: 'receiptScansPerDay',
        label: 'Bill scans per person, per day',
        type: 'number',
        min: 0,
        max: 1000,
        fromEnv: () => env.openai.receiptScansPerDay,
      },
      {
        key: 'itineraryChatsPerDay',
        label: 'AI planner chat messages per person, per day',
        type: 'number',
        min: 0,
        max: 1000,
        fromEnv: () => env.openai.itineraryChatsPerDay,
      },
      {
        key: 'smartPlanner',
        label: 'Smart itinerary planner in the app',
        type: 'text',
        placeholder: 'off',
        pattern: /^(on|off)$/,
        patternHint: 'Write on or off',
        help: 'on: the apps show the smart planner (Replan with AI opens Tell Daizo, which can add, remove and replan days). Turn it on only after testing it live. off hides it again within a minute.',
        fromEnv: () => env.openai.smartPlanner,
      },
    ],
  },
  {
    key: 'geoapify',
    name: 'Geoapify',
    purpose:
      "Suggests hotels and places to visit at a trip's destination, on the Stays and Attractions tabs. Without a key the tabs simply show no suggestions.",
    steps: [
      {
        title: 'Create a Geoapify account',
        body: 'Sign up with a work email address. The free plan needs no card and allows 3,000 requests a day, which is far more than the app uses: one destination is looked up once a day however many people are going there.',
        link: { label: 'Open Geoapify', url: 'https://myprojects.geoapify.com/register' },
      },
      {
        title: 'Create a project',
        body: 'On My Projects choose Add a new project and name it Splix. The project page shows its API key.',
        link: { label: 'Open My Projects', url: 'https://myprojects.geoapify.com/projects' },
      },
      {
        title: 'Paste the key here and set the limits',
        body: 'The limits count only fresh lookups, when a destination is not already known from the last 24 hours. Name searches on the Stays and Attractions tabs have their own pair: each new name typed is one lookup. Together they keep one busy day well inside the free plan.',
      },
    ],
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        type: 'secret',
        pattern: /^[A-Za-z0-9]{20,64}$/,
        patternHint: 'Copy the key exactly as Geoapify shows it (letters and numbers only)',
        fromEnv: () => env.geoapify.apiKey,
      },
      {
        key: 'userDailyCap',
        label: 'Fresh lookups per person, per day',
        type: 'number',
        min: 0,
        max: 1000,
        fromEnv: () => env.geoapify.userDailyCap,
      },
      {
        key: 'globalDailyCap',
        label: 'Fresh lookups for everyone, per day',
        type: 'number',
        min: 0,
        max: 100000,
        fromEnv: () => env.geoapify.globalDailyCap,
      },
      {
        key: 'searchUserDailyCap',
        label: 'Name searches per person, per day',
        type: 'number',
        min: 0,
        max: 5000,
        fromEnv: () => env.geoapify.searchUserDailyCap,
      },
      {
        key: 'searchGlobalDailyCap',
        label: 'Name searches for everyone, per day',
        type: 'number',
        min: 0,
        max: 200000,
        fromEnv: () => env.geoapify.searchGlobalDailyCap,
      },
    ],
  },
  {
    key: 'googlePlaces',
    name: 'Google Places',
    purpose:
      'Finds hotels and places by name in the search box on the Stays and Attractions tabs, including small businesses Geoapify does not know. Without a key, past the daily limit, or when Google fails, the search uses Geoapify instead.',
    steps: [
      {
        title: 'Create or open the Google Cloud project',
        body: 'Billing must be on in the project, and Places API (New) enabled in its API Library.',
        link: { label: 'Open Google Cloud', url: 'https://console.cloud.google.com/apis/library/places.googleapis.com' },
      },
      {
        title: 'Create a key and restrict it',
        body: "Under APIs & Services > Credentials, create an API key. Restrict it to Places API (New) and to the server's IP addresses. The key stays on the server: the app never sees it.",
        link: { label: 'Open Credentials', url: 'https://console.cloud.google.com/apis/credentials' },
      },
      {
        title: 'Paste the key here and set the limit',
        body: 'The limit counts every call to Google (searches and picked places) for everyone in any 24 hours. Past it, the search uses Geoapify until the next day.',
      },
    ],
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        type: 'secret',
        pattern: /^AIza[0-9A-Za-z_-]{30,60}$/,
        patternHint: 'Copy the key exactly as Google Cloud shows it (it starts with AIza)',
        fromEnv: () => env.googlePlaces.apiKey,
      },
      {
        key: 'dailyCap',
        label: 'Google calls for everyone, per day',
        type: 'number',
        min: 0,
        max: 100000,
        fromEnv: () => env.googlePlaces.dailyCap,
      },
    ],
  },
  {
    key: 'r2',
    name: 'Cloudflare R2',
    purpose: 'Stores the photos and files people upload, in the gallery and in chat.',
    warning:
      'Moving to a different bucket or Cloudflare account: files already uploaded stay in the old bucket, so they stop showing in the app until they are copied into the new one.',
    steps: [
      {
        title: 'Create a Cloudflare account',
        body: 'Skip this if the business already has one. The free plan is enough.',
        link: { label: 'Open Cloudflare', url: 'https://dash.cloudflare.com/sign-up' },
      },
      {
        title: 'Turn on R2',
        body: 'In the Cloudflare dashboard open R2 Object Storage and turn it on. Cloudflare asks for a payment method; the free allowance covers 10 GB.',
        link: { label: 'Open R2', url: 'https://dash.cloudflare.com/?to=/:account/r2/overview' },
      },
      {
        title: 'Create a bucket',
        body: 'Choose Create bucket and give it a name, for example splitx-media. Leave public access off: this server hands out the links to the files.',
      },
      {
        title: 'Create an API token',
        body: 'Open Manage API tokens and choose Create Account API token. Give it Object Read & Write, and apply it to that one bucket only.',
        link: { label: 'Open API tokens', url: 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens' },
      },
      {
        title: 'Paste the values here',
        body: 'Cloudflare shows the Access Key ID and the Secret Access Key once only, right after the token is made. The account ID is on the R2 overview page.',
      },
    ],
    fields: [
      {
        key: 'accountId',
        label: 'Account ID',
        type: 'text',
        placeholder: '0123456789abcdef0123456789abcdef',
        // It becomes part of the address the server calls, so nothing that
        // could turn it into a different address is allowed through.
        pattern: /^[a-f0-9]{32}$/i,
        patternHint: 'The account ID is 32 letters and numbers',
        fromEnv: () => env.r2?.accountId || '',
      },
      {
        key: 'accessKeyId',
        label: 'Access Key ID',
        type: 'secret',
        pattern: /^[A-Za-z0-9]{16,128}$/,
        patternHint: 'Copy the Access Key ID exactly as Cloudflare shows it',
        fromEnv: () => env.r2?.accessKeyId || '',
      },
      {
        key: 'secretAccessKey',
        label: 'Secret Access Key',
        type: 'secret',
        pattern: /^[A-Za-z0-9+/=_-]{20,128}$/,
        patternHint: 'Copy the Secret Access Key exactly as Cloudflare shows it',
        fromEnv: () => env.r2?.secretAccessKey || '',
      },
      {
        key: 'bucket',
        label: 'Bucket name',
        type: 'text',
        placeholder: 'splitx-media',
        pattern: /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
        patternHint: 'Lowercase letters, numbers and dashes, exactly as the bucket is named',
        fromEnv: () => env.r2?.bucket || '',
      },
    ],
  },
  {
    key: 'stream',
    name: 'Stream',
    purpose: 'Runs the voice and video calls.',
    warning:
      'Moving to a different Stream app is a fresh start. Calls in progress end, and people can call again once their app has fetched a new token, which it does by itself.',
    steps: [
      {
        title: 'Create a Stream account',
        body: 'Sign up on getstream.io.',
        link: { label: 'Open Stream', url: 'https://getstream.io/try-for-free/' },
      },
      {
        title: 'Create an app',
        body: 'In the Stream dashboard choose Create App. Name it Splix and pick the region closest to most of your users.',
        link: { label: 'Open the dashboard', url: 'https://dashboard.getstream.io/' },
      },
      {
        title: 'Find the key and the secret',
        body: 'Open the app you just created. Under App Access Keys there is a Key and a Secret.',
      },
      {
        title: 'Paste both here',
        body: 'Nothing has to change in the mobile app: it asks this server for the key every time it needs one.',
      },
    ],
    fields: [
      {
        key: 'apiKey',
        label: 'Key',
        // Not a secret: the mobile app is handed this value to start a call.
        type: 'text',
        pattern: /^[a-z0-9]{6,40}$/i,
        patternHint: 'Copy the key exactly as Stream shows it',
        fromEnv: () => env.streamApiKey,
      },
      {
        key: 'apiSecret',
        label: 'Secret',
        type: 'secret',
        pattern: /^[a-z0-9]{20,120}$/i,
        patternHint: 'Copy the secret exactly as Stream shows it',
        fromEnv: () => env.streamApiSecret,
      },
    ],
  },
  {
    key: 'apns',
    name: 'Apple push (iPhone calls)',
    purpose:
      'Makes group calls ring on iPhones like a phone call, with the iPhone call screen, also when the phone is locked or the app was closed. Without it iPhones get an ordinary notification instead.',
    warning:
      'Expo needs the same key for the other iPhone notifications; that is set up in Expo, not here. Revoking the key in Apple Developer stops both.',
    steps: [
      {
        title: 'Create an Apple push key, or use the one you have',
        body: 'A push key is a file ending in .p8. To make one: in Apple Developer open Keys, add a key, tick Apple Push Notifications service (APNs) and choose Sandbox & Production. Apple lets you download the file once only, so keep it somewhere safe.',
        link: { label: 'Open Keys', url: 'https://developer.apple.com/account/resources/authkeys/list' },
      },
      {
        title: 'Note the Key ID and the Team ID',
        body: "The Key ID is on the key's page (10 letters and numbers). The Team ID is in Membership details.",
        link: { label: 'Open Membership details', url: 'https://developer.apple.com/account#MembershipDetailsCard' },
      },
      {
        title: 'Paste them here',
        body: 'Open the .p8 file in a text editor and copy all of it, including the BEGIN and END lines. The bundle ID is the iPhone app\'s: com.daizo.app. For the environment write production (App Store and TestFlight builds); a phone with a build run from Xcode is still reached, it just takes Apple one extra answer the first time.',
      },
    ],
    fields: [
      {
        key: 'keyId',
        label: 'Key ID',
        type: 'text',
        placeholder: 'ABC123DEFG',
        pattern: /^[A-Z0-9]{10}$/,
        patternHint: 'The Key ID is 10 capital letters and numbers',
        fromEnv: () => env.apns.keyId,
      },
      {
        key: 'teamId',
        label: 'Team ID',
        type: 'text',
        placeholder: 'ABC123DEFG',
        pattern: /^[A-Z0-9]{10}$/,
        patternHint: 'The Team ID is 10 capital letters and numbers',
        fromEnv: () => env.apns.teamId,
      },
      {
        key: 'privateKey',
        label: 'Key file (.p8)',
        type: 'secret',
        placeholder: '-----BEGIN PRIVATE KEY----- ...',
        // A box in the panel is one line, so the file arrives with its line
        // breaks gone. Only the key itself is kept (see normalize).
        pattern: /^(?:-----BEGIN PRIVATE KEY-----)?[A-Za-z0-9+/=\s]{100,2000}(?:-----END PRIVATE KEY-----)?$/,
        patternHint: 'Paste the whole .p8 file, from -----BEGIN PRIVATE KEY----- to -----END PRIVATE KEY-----',
        normalize: (value) =>
          value
            .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
            .replace(/\s+/g, ''),
        fromEnv: () => env.apns.privateKey,
      },
      {
        key: 'bundleId',
        label: 'Bundle ID',
        type: 'text',
        placeholder: 'com.daizo.app',
        pattern: /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/,
        patternHint: 'Write the bundle ID exactly as in Xcode, for example com.daizo.app',
        fromEnv: () => env.apns.bundleId,
      },
      {
        key: 'environment',
        label: 'Environment',
        type: 'text',
        placeholder: 'production',
        pattern: /^(?:production|sandbox)$/,
        patternHint: 'Write production or sandbox',
        help: 'Where a call is sent first: production for App Store and TestFlight builds, sandbox for builds run from Xcode.',
        fromEnv: () => env.apns.environment,
      },
    ],
  },
  {
    key: 'appleSignIn',
    name: 'Sign in with Apple (account deletion)',
    purpose:
      "When someone who signed in with Apple deletes their account, Apple requires the app to cancel that sign-in with Apple too. This key lets the server do it. Without it, accounts are still deleted; only Apple's side is left as it was.",
    warning:
      'Use a key with "Sign in with Apple" ticked. The Apple push key works too, but only if that service was ticked when the key was made.',
    steps: [
      {
        title: 'Create a key with Sign in with Apple ticked',
        body: 'In Apple Developer open Keys and add a key. Tick Sign in with Apple, press Configure and choose the app com.daizo.app as the primary App ID. Download the .p8 file: Apple allows that once only.',
        link: { label: 'Open Keys', url: 'https://developer.apple.com/account/resources/authkeys/list' },
      },
      {
        title: 'Note the Key ID and the Team ID',
        body: "The Key ID is on the key's page (10 letters and numbers). The Team ID is in Membership details.",
        link: { label: 'Open Membership details', url: 'https://developer.apple.com/account#MembershipDetailsCard' },
      },
      {
        title: 'Paste them here',
        body: 'Open the .p8 file in a text editor and copy all of it, including the BEGIN and END lines. Save: the server asks Apple straight away whether it accepts the key.',
      },
    ],
    fields: [
      {
        key: 'keyId',
        label: 'Key ID',
        type: 'text',
        placeholder: 'ABC123DEFG',
        pattern: /^[A-Z0-9]{10}$/,
        patternHint: 'The Key ID is 10 capital letters and numbers',
        fromEnv: () => env.apple.signInKeyId,
      },
      {
        key: 'teamId',
        label: 'Team ID',
        type: 'text',
        placeholder: 'ABC123DEFG',
        pattern: /^[A-Z0-9]{10}$/,
        patternHint: 'The Team ID is 10 capital letters and numbers',
        fromEnv: () => env.apple.signInTeamId,
      },
      {
        key: 'privateKey',
        label: 'Key file (.p8)',
        type: 'secret',
        placeholder: '-----BEGIN PRIVATE KEY----- ...',
        // A box in the panel is one line, so the file arrives with its line
        // breaks gone. Only the key itself is kept (see normalize).
        pattern: /^(?:-----BEGIN PRIVATE KEY-----)?[A-Za-z0-9+/=\s]{100,2000}(?:-----END PRIVATE KEY-----)?$/,
        patternHint: 'Paste the whole .p8 file, from -----BEGIN PRIVATE KEY----- to -----END PRIVATE KEY-----',
        normalize: (value) =>
          value
            .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '')
            .replace(/\s+/g, ''),
        fromEnv: () => env.apple.signInPrivateKey,
      },
    ],
  },
  {
    key: 'firebase',
    name: 'Firebase (phone sign-in)',
    purpose:
      'Lets people sign up and log in with their phone number. Firebase sends the SMS code; this server checks with Firebase that the number really was confirmed. Without it, phone sign-in says it is not set up and everything else keeps working.',
    warning:
      'The key file gives full access to the Firebase project. Paste it here only, never in a chat or an email, and delete the downloaded file once it is saved here.',
    steps: [
      {
        title: 'Create a private key in the Firebase project',
        body: 'Sign in with an account that is Owner of the project (for example splix-e3191). Open Project settings, then the Service accounts tab, and choose Generate new private key. A .json file is downloaded.',
        link: { label: 'Open Firebase', url: 'https://console.firebase.google.com/' },
      },
      {
        title: 'Open the downloaded file',
        body: 'Open the .json file in a text editor such as Notepad, select everything and copy it. It starts with { and ends with }.',
      },
      {
        title: 'Paste the whole file here',
        body: 'Paste it into the box and save. Then delete the downloaded file: the key is kept here, locked.',
      },
    ],
    fields: [
      {
        key: 'serviceAccount',
        label: 'Service account key (.json)',
        type: 'secret',
        placeholder: '{ "type": "service_account", ... }',
        // A box in the panel is one line, so the file arrives with its line
        // breaks gone, which JSON does not mind.
        pattern: /^\{[\s\S]{100,10000}\}$/,
        patternHint: 'Paste the whole .json file, from the first { to the last }',
        // Only what checking a sign-in needs is kept.
        normalize: (value) => {
          try {
            const { type, project_id: projectId, client_email: clientEmail, private_key: privateKey } = JSON.parse(value);
            return JSON.stringify({ type, project_id: projectId, client_email: clientEmail, private_key: privateKey });
          } catch {
            // Not JSON: kept as typed, and the connection test says what is wrong.
            return value;
          }
        },
        fromEnv: () => env.firebase.serviceAccount,
      },
    ],
  },
  {
    key: 'msg91',
    name: 'MSG91 (phone sign-in SMS)',
    purpose:
      'Sends the SMS code when someone signs up or logs in with their phone number, and checks the code they type. Without it, phone sign-in says it is not set up and everything else keeps working.',
    steps: [
      {
        title: 'Create an OTP template in MSG91',
        body: 'In MSG91, open OTP and create a template with the ##OTP## variable, for example "##OTP## is your Daizo code. It expires in 10 minutes." For India the same text must be approved on DLT, with Daizo\'s sender ID. Copy the template ID.',
        link: { label: 'Open MSG91', url: 'https://control.msg91.com/' },
      },
      {
        title: 'Copy the Auth Key',
        body: 'In MSG91, open your name (top right) > Authkey, and copy the key. Keep it private.',
      },
      {
        title: 'Paste the Auth Key and template ID here',
        body: 'Then add a test number, such as +919999999999=123456, for App Store review: it gets no SMS and always takes that code.',
      },
    ],
    fields: [
      {
        key: 'authKey',
        label: 'Auth Key',
        type: 'secret',
        placeholder: 'MSG91 auth key',
        pattern: /^[A-Za-z0-9]{16,64}$/,
        patternHint: 'Letters and digits only, as MSG91 shows it',
        fromEnv: () => env.msg91.authKey,
      },
      {
        key: 'templateId',
        label: 'OTP template ID',
        type: 'text',
        placeholder: '64f0c0ffee0123456789abcd',
        pattern: /^[A-Za-z0-9_-]{6,64}$/,
        patternHint: 'The template ID from MSG91 > OTP',
        fromEnv: () => env.msg91.templateId,
      },
      {
        key: 'otpLength',
        label: 'Digits in the code',
        type: 'number',
        min: 4,
        max: 9,
        fromEnv: () => env.msg91.otpLength,
      },
      {
        key: 'otpExpiry',
        label: 'Code expires after (minutes)',
        type: 'number',
        min: 1,
        max: 60,
        fromEnv: () => env.msg91.otpExpiry,
      },
      {
        key: 'countries',
        label: 'Countries (codes, comma separated)',
        type: 'text',
        placeholder: '91',
        pattern: /^\s*\d{1,3}(\s*,\s*\d{1,3})*\s*$/,
        patternHint: 'Country calling codes, for example 91 or 91, 1',
        help: '91 is India. Add 1 for the US only once MSG91 can send there.',
        fromEnv: () => env.msg91.countries,
      },
      {
        key: 'testNumbers',
        label: 'Test numbers (number=code)',
        type: 'text',
        placeholder: '+919999999999=123456',
        pattern: /^\s*\+?[\d\s-]{7,20}\s*=\s*\d{4,9}\s*(,\s*\+?[\d\s-]{7,20}\s*=\s*\d{4,9}\s*)*$/,
        patternHint: 'Write number=code, separated by commas',
        help: 'No SMS is sent to these numbers; they always take their code. For App Store review and testing. Use numbers nobody owns.',
        optional: true,
        fromEnv: () => env.msg91.testNumbers,
      },
    ],
  },
  {
    key: 'revenuecat',
    name: 'RevenueCat (buying credits)',
    purpose:
      'Adds credits when someone buys a credit pack in the App Store or Google Play. RevenueCat tells this server about each purchase; the app never adds credits itself. Without it, purchases add nothing.',
    steps: [
      {
        title: 'Create the credit packs in both stores and in RevenueCat',
        body: 'Each pack is a consumable product (for example daizo_credits_100) in App Store Connect and Google Play, added to the RevenueCat project.',
        link: { label: 'Open RevenueCat', url: 'https://app.revenuecat.com/' },
      },
      {
        title: 'Add the webhook in RevenueCat',
        body: 'Project settings > Integrations > Webhooks. URL: this server followed by /api/v1/webhooks/revenuecat. Make up a long random Authorization header value and enter it there.',
      },
      {
        title: 'Paste the same header value and the packs here',
        body: 'Packs: each product ID and how many credits it gives, for example daizo_credits_100=100, daizo_credits_500=550.',
      },
    ],
    fields: [
      {
        key: 'webhookAuth',
        label: 'Authorization header value',
        type: 'secret',
        placeholder: 'a long random text',
        pattern: /^[\x21-\x7E ]{24,200}$/,
        patternHint: 'Use at least 24 characters, the same as in RevenueCat',
        fromEnv: () => env.revenuecat.webhookAuth,
      },
      {
        key: 'packs',
        label: 'Credit packs',
        type: 'text',
        placeholder: 'daizo_credits_100=100, daizo_credits_500=550',
        pattern: /^\s*[A-Za-z0-9._:-]{1,100}\s*=\s*\d{1,6}\s*(,\s*[A-Za-z0-9._:-]{1,100}\s*=\s*\d{1,6}\s*)*$/,
        patternHint: 'Write product_id=credits, separated by commas',
        fromEnv: () => env.revenuecat.packs,
      },
      {
        key: 'acceptSandbox',
        label: 'Test purchases add credits (1 = yes, 0 = no)',
        type: 'number',
        min: 0,
        max: 1,
        help: 'Keep 1 while testing with TestFlight and Play test accounts. Set 0 once the app is in the stores.',
        fromEnv: () => env.revenuecat.acceptSandbox,
      },
    ],
  },
  {
    key: 'rekognition',
    name: 'Amazon Rekognition (face scan)',
    purpose:
      'Finds the photos a person is in, for the gallery\'s Face Scan. Each group\'s faces are kept apart in AWS, and deleting a photo or group deletes its faces there. Without it, Face Scan uses our own face service as before.',
    warning:
      'Faces are personal data. In AWS, turn on the AI services opt-out (AWS Organizations > Policies) so AWS does not keep photos to improve its own service, and mention face scanning in the privacy policy.',
    steps: [
      {
        title: 'Create an AWS account and pick the Mumbai region',
        body: 'Use the company card. Face Scan runs in Asia Pacific (Mumbai), ap-south-1, so photos are handled in India. It costs about 1 US dollar per 1,000 photos added, and a scan a fraction of a rupee.',
        link: { label: 'Open AWS', url: 'https://console.aws.amazon.com/' },
      },
      {
        title: 'Make a user that can only use Rekognition',
        body: 'IAM > Users > Create user (for example daizo-face-scan), no console access. Add an inline policy allowing these Rekognition actions on all resources: CreateCollection, DeleteCollection, ListCollections, IndexFaces, DeleteFaces, DetectFaces, SearchFacesByImage. Then Security credentials > Create access key (for "Application running outside AWS").',
        link: { label: 'Open IAM users', url: 'https://console.aws.amazon.com/iam/home#/users' },
      },
      {
        title: 'Paste the access key and secret here',
        body: 'The secret is shown once in AWS: paste it here only. Once saved, photos already in groups are scanned again with Amazon Rekognition, newest first.',
      },
    ],
    fields: [
      {
        key: 'accessKeyId',
        label: 'Access key ID',
        type: 'text',
        placeholder: 'AKIA...',
        pattern: /^(AKIA|ASIA)[A-Z0-9]{16}$/,
        patternHint: 'An access key ID starts with AKIA and has 20 characters',
        fromEnv: () => env.rekognition.accessKeyId,
      },
      {
        key: 'secretAccessKey',
        label: 'Secret access key',
        type: 'secret',
        placeholder: 'the 40-character secret',
        pattern: /^[A-Za-z0-9/+=]{40}$/,
        patternHint: 'The secret has 40 characters',
        fromEnv: () => env.rekognition.secretAccessKey,
      },
      {
        key: 'region',
        label: 'Region',
        type: 'text',
        placeholder: 'ap-south-1',
        pattern: /^[a-z]{2}(-[a-z]+)+-\d$/,
        patternHint: 'An AWS region code, for example ap-south-1 (Mumbai)',
        fromEnv: () => env.rekognition.region,
      },
      {
        key: 'matchThreshold',
        label: 'Match level (percent)',
        type: 'number',
        min: 50,
        max: 99,
        help: 'How sure AWS must be that it is the same person. 90 is a good start; lower finds more photos and more wrong ones.',
        fromEnv: () => env.rekognition.matchThreshold,
      },
    ],
  },
  {
    key: 'google',
    name: 'Google Sign-In',
    purpose: 'Lets people sign up and log in with their Google account.',
    warning:
      'These IDs are also built into the mobile app. A new ID only starts working once an app version that contains it has been released, so give the same IDs to your developer. IDs saved here are accepted in addition to the ones the server was set up with, so people on the current app version can keep signing in.',
    // Added to what the server already accepts rather than replacing it. See
    // googleClientIds() in ./store.js.
    addsToEnv: true,
    steps: [
      {
        title: 'Create a Google Cloud project',
        body: 'Sign in with the Google account that should own the project and name the project Splix.',
        link: { label: 'Open Google Cloud', url: 'https://console.cloud.google.com/projectcreate' },
      },
      {
        title: 'Fill in the consent screen',
        body: 'This is what people see when they choose their Google account. Enter the app name and a support email address, and choose External so that anyone with a Google account can sign in.',
        link: { label: 'Open the consent screen', url: 'https://console.cloud.google.com/apis/credentials/consent' },
      },
      {
        title: 'Create three client IDs',
        body: 'Open Credentials, choose Create credentials, then OAuth client ID. Do this three times. Web application: needs nothing more. Android: enter the package name com.splity.app and the SHA-1 signing fingerprint, which your developer can give you. iOS: enter the bundle ID com.splity.app.',
        link: { label: 'Open Credentials', url: 'https://console.cloud.google.com/apis/credentials' },
      },
      {
        title: 'Give the same IDs to your developer',
        body: 'The mobile app has these IDs built in, and needs a new version to use new ones.',
      },
      {
        title: 'Paste the IDs here',
        body: 'Each one ends in .apps.googleusercontent.com.',
      },
    ],
    fields: ['web', 'ios', 'android'].map((platform) => ({
      key: `${platform}ClientId`,
      label: { web: 'Web client ID', ios: 'iOS client ID', android: 'Android client ID' }[platform],
      // Not a secret: every copy of the app carries these.
      type: 'text',
      placeholder: '1234567890-abc123.apps.googleusercontent.com',
      pattern: /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/,
      patternHint: 'A client ID ends in .apps.googleusercontent.com',
      optional: true,
      fromEnv: () => env.google[`${platform}ClientId`],
    })),
  },
];

// No prototype underneath: looked up with a name that arrives in a request,
// and '__proto__' or 'constructor' must find nothing rather than something.
const BY_KEY = Object.assign(
  Object.create(null),
  Object.fromEntries(INTEGRATIONS.map((integration) => [integration.key, integration]))
);
const INTEGRATION_KEYS = INTEGRATIONS.map((integration) => integration.key);

module.exports = { INTEGRATIONS, BY_KEY, INTEGRATION_KEYS };
