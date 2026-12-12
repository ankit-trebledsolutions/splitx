# Splix API Documentation

REST API for Splix — the expense-splitting and group trip-planning app.

- **Base URL (local):** `http://localhost:4000/api/v1`
- **Format:** JSON request and response bodies (`Content-Type: application/json`), except photo, video and chat file uploads, which are `multipart/form-data`.
- **Uploaded images** are served statically from `http://localhost:4000/uploads/<filename>` (no auth required).

## Conventions

### Response envelope

Every successful response is wrapped in:

```json
{ "success": true, "data": { ... } }
```

Every error response is:

```json
{ "success": false, "message": "Human-readable error message" }
```

Errors the app needs to branch on also carry a machine-readable `code`, and sometimes extra fields next to it (see the tables under Auth and Itinerary).

| Status | Meaning |
| --- | --- |
| 400 | Validation failed (zod/Mongoose) or malformed id |
| 401 | Missing/invalid/expired JWT |
| 403 | Authenticated but not allowed (e.g. not a group member) |
| 404 | Resource or route not found |
| 409 | Duplicate value (e.g. email already registered) |
| 426 | This build of the app is too old and must be updated (`code: "APP_UPDATE_REQUIRED"`, see App updates). Every request answers this until a newer build is installed |
| 429 | Rate limit exceeded (auth routes: 50 requests / 15 min per IP; AI itinerary planning: see Itinerary) |
| 500 | Server error |
| 503 | A feature that depends on an outside service is not set up or is switched off for now (AI itinerary planning) |

### Authentication

All endpoints **except** `/health`, `/app/release`, `/app/branding` and the `/auth/*` routes require a JWT:

```
Authorization: Bearer <token>
```

The token is returned by `POST /auth/register` and `POST /auth/login`.

### IDs and dates

- All ids are MongoDB ObjectIds (24-char hex strings).
- Dates are accepted as ISO-8601 strings (e.g. `"2026-08-15T10:00:00.000Z"`) and returned in the same format.
- All documents carry `createdAt` / `updatedAt` timestamps.

---

## Health

### `GET /health`

No auth. Returns `{ "success": true, "status": "ok" }`.

---

## App updates

Force update. Every build of the app has a number that goes up with each release (Android `versionCode`, iOS build number; both in `mobile/app.json`). The app sends it with every request:

```
X-App-Platform: android | ios
X-App-Build: 7
X-App-Version: 1.2.0
```

An owner sets, per platform in the admin panel, the lowest build still allowed in (`minBuild`), the newest build that exists (`latestBuild`), its label, where to get it (`downloadUrl`) and what is new. A request from a build below `minBuild` is answered **426** on every endpoint, whatever it asked for:

```json
{ "success": false, "message": "Please update Splix to continue.", "code": "APP_UPDATE_REQUIRED",
  "platform": "android", "build": 2, "minBuild": 3, "latestBuild": 4, "latestVersion": "1.2.0",
  "downloadUrl": "https://.../splix-1.2.0.apk", "notes": "..." }
```

The app shows a screen it cannot dismiss whose one button opens `downloadUrl`. A request that names no build (the admin panel, curl, builds from before the headers existed) is never refused, so builds older than the first one that sends the headers cannot be forced. Only `minBuild` forces anything; a build below `latestBuild` is told once that an update is available and carries on. The settings are cached for up to a minute per server process after a change.

### `GET /app/release`

No auth, and never refused. What the calling build is told, from its headers (`?platform=` for anyone else; `android` by default):

`{ "data": { "release": { "platform", "build", "minBuild", "latestBuild", "latestVersion", "downloadUrl", "notes", "updateRequired", "updateAvailable", "features" } } }`

`build` is `null`, and both flags `false`, when no build was named.

`features` lists what this server can do that the app should only offer once it is there (Dec 2026): `{ "reminderPeople": true, "transcribe": true, "itineraryPlanner": false }`.

- `reminderPeople`: reminders for picked people (`scope: "people"`). The app hides "Pick" until it sees it.
- `transcribe`: `POST /assistant/transcribe` is there (the mic on Plan with AI's "Anything else?").
- `itineraryPlanner`: the smart planner (whole days through Tell Daizo). Off until an owner turns it on in the admin panel: Integrations, OpenAI, "Smart itinerary planner in the app" = `on` (or `SMART_PLANNER=on`). The server plans whole days either way; the switch only tells the app to offer it.

### Admin panel

Under `/admin/app-release`, owners only.

| Endpoint | Does |
| --- | --- |
| `GET /admin/app-release` | `{ "settings": { "android": { "minBuild", "latestBuild", "latestVersion", "downloadUrl", "notes" }, "ios": { ...the same }, "updatedAt" } }` |
| `PUT /admin/app-release` | the same fields for both platforms. Whole numbers; `minBuild` ≤ `latestBuild`; `downloadUrl` is `https://` and required whenever `minBuild` > 0 |

---

## Branding

The app's name and logo, set by owners in the admin panel under General Settings → Branding. One settings document (`backend/src/models/Branding.js`); with nothing saved the app is **Daizo** with the built-in logo (a stored "Splix", the old default, also reads as Daizo). The app reads it on every start and keeps a copy for offline starts; the admin panel draws it in its sidebar and on its sign-in page.

The name keeps the wordmark's look: the Splix wordmark is Poppins ExtraBold lettering with the "x" drawn as the logo's two chevrons, and an admin-set name is drawn the same way, every `x`/`X` in it as that mark (`mobile/src/components/BrandWordmark.js`). Changing the name here does not change the app's name under its icon on the phone, which is in the installed build (`expo.name` in `mobile/app.json`).

### `GET /app/branding`

No auth, ahead of the force-update gate like `/app/release`.

`{ "data": { "branding": { "appName", "logoUrl", "inviteBaseUrl", "updatedAt" } } }`

`logoUrl` is a full address, or `null` for the built-in mark. `inviteBaseUrl` is where group invite links point (`https://<host>/join`; see **Invite links** under Groups). The settings are cached for up to a minute per server process after a change.

### Admin panel

Under `/admin/branding`, owners only.

| Endpoint | Does |
| --- | --- |
| `GET /admin/branding` | `{ "settings": { "appName", "logoUrl", "updatedAt" } }` |
| `PUT /admin/branding` | body `{ "appName" }`: 2–20 characters, one line |
| `POST /admin/branding/logo` | multipart, one `logo` field: PNG, JPEG or WebP up to 2 MB. Put the right way up, shrunk to at most 512 px on its longer side and stored as PNG through the usual file storage (R2, or `/uploads` locally). The previous file is deleted. Returns `settings` |
| `DELETE /admin/branding/logo` | back to the built-in logo; the file is deleted. Returns `settings` |

SVG is refused on purpose: served back from the API's origin it could carry script, and the app cannot draw one.

---

## Auth

Email sign-up is two steps: `register` creates an **unverified** account and emails a 6-digit code, and `verify-email` exchanges that code for a session. No token is issued until the address is proven. Accounts created before verification existed, and Google accounts, count as verified.

**One-time codes** (sign-up and password reset alike): valid 10 minutes, single use, dead after 5 wrong guesses, at most one per 60 seconds and 5 per hour per account. Only a hash is stored.

**Error codes.** Auth errors the app needs to branch on carry a `code` next to `message`:

| `code` | Status | Meaning | Extra fields |
| --- | --- | --- | --- |
| `EMAIL_NOT_VERIFIED` | 403 | Right password, address never confirmed. A fresh code was emailed (unless one went out in the last 60s). | `email`, `retryAfter` |
| `OTP_COOLDOWN` | 429 | A code was requested less than 60s ago; the earlier one is still valid. | `retryAfter` (seconds) |
| `OTP_LIMIT` | 429 | 5 codes already sent this hour. | |

### `POST /auth/register`

| Body field | Type | Rules |
| --- | --- | --- |
| `name` | string | required, 2–60 chars |
| `email` | string | required, valid email |
| `password` | string | required, min 8 chars |
| `phone` | string | optional, 7–15 digits; `+`, spaces, `-` and `()` allowed; saved as `+<country code><number>` (see Phone number format) |

Before anything is sent, the address is checked: common typos get a suggestion (`gmial.com` → "Did you mean …@gmail.com?"), throwaway inbox domains are refused, and the domain must be able to receive mail (DNS). All `400`.

An email that is registered but **still unverified** can be registered again: the new name and password replace the old and a new code is sent, so an address can't be blocked by someone who doesn't own it. A verified email answers `409`.

**Response `201`:** `{ "data": { "verificationRequired": true, "email", "sent": true, "retryAfter": 60 } }` and no token. `devOtp` is added only in test mode (the sender is Resend's `onboarding@resend.dev`, which can't reach other people's inboxes, so the code is not emailed and the app shows it instead), or when the server has no email provider configured and is not in production. Saving a sender on a verified domain ends test mode. Password reset codes are never returned this way.

### `POST /auth/verify-email`

| Body field | Type | Rules |
| --- | --- | --- |
| `email` | string | required |
| `otp` | string | required, exactly 6 digits |

Marks the account verified, sends the welcome email and logs the person in.

**Response `200`:** `{ "data": { "user": { "_id", "name", "email", "emailVerified": true, ... }, "token": "<jwt>" } }`

### `POST /auth/resend-code`

| Body field | Type | Rules |
| --- | --- | --- |
| `email` | string | required |
| `purpose` | enum | `verify-email` \| `reset-password` |

Always answers `200 { "sent": true, "retryAfter": 60 }` for unknown or already-verified emails, so it can't be used to discover accounts.

### `POST /auth/login`

| Body field | Type | Rules |
| --- | --- | --- |
| `email` | string | required |
| `password` | string | required |

**Response `200`:** `{ "data": { "user", "token" } }`. An unverified account gets `403 EMAIL_NOT_VERIFIED` (only after the password checks out, so it reveals nothing to a guesser).

### `POST /auth/google`

Body: `{ "idToken" }`. Signs up or logs in with Google; the account is verified from the start.

### `POST /auth/apple`

Sign in with Apple, for sign-up and sign-in alike. Answers exactly like `/auth/google`: `{ user, token }`.

| Body field | Type | Rules |
| --- | --- | --- |
| `identityToken` | string | required, from Apple |
| `fullName` | string or object | optional. Text (`"Riya Sen"`) or Apple's object (`{ "givenName": "Riya", "familyName": "Sen" }`). Apple gives it to the app on the very first sign-in only; it is saved when the account is made. `name` (text) is accepted too. |
| `email` | string | optional, **not used**: the address is only ever taken from Apple's token |
| `authorizationCode` | string | optional but **please send it every time**: the server swaps it for a token it keeps (sealed), so it can revoke the Apple sign-in if the account is deleted |
| `intent` | `login` | `signup` | optional, as for Google |

```json
POST /api/v1/auth/apple
{
  "identityToken": "eyJraWQiOi...",
  "fullName": "Riya Sen",
  "email": "riya.sen@icloud.com",
  "authorizationCode": "c1a2b3..."
}
```

The token is checked against Apple's keys (`https://appleid.apple.com/auth/keys`), issuer `https://appleid.apple.com`, audience `com.daizo.app` (`APPLE_CLIENT_IDS` on the server). The token's `sub` is the Apple user ID.

- Same Apple ID as before: that account signs in.
- New Apple ID whose verified email matches an account: linked to it.
- Otherwise a new account. If Apple shares no email, the account has `"email": null`; with no name and only a private relay address, `needsName: true` (Complete Profile asks).

`401` when the token cannot be verified (`{ "success": false, "message": "Apple sign-in could not be verified. Please try again." }`), `403 ACCOUNT_SUSPENDED` for a suspended account.

### `DELETE /users/me` 🔒

The signed-in person deletes their account (App Store rule 5.1.1(v)). No body needed. **Response `200`:** `{ "success": true }`

| Body field | Type | Rules |
| --- | --- | --- |
| `authorizationCode` | string | optional: a fresh code from Sign in with Apple, only for an Apple account that signed in without sending one (the server then revokes with that) |

What happens:

- **Deleted:** name, email, phone numbers, username, picture, bio, invite code, password, push tokens, the Google / Apple / phone links; personal expenses, budgets, personal tasks, group tasks assigned only to them, reminders they set, notifications, credits, support reports, face tags on photos.
- **Removed from every group.** A group with nobody else in it is deleted. A group they ran gets a new admin (the creator if still there, otherwise the longest-standing member).
- **Kept, for the other members:** shared expenses and payments with their amounts, so balances do not change; chat messages; photos in group albums. They show as **"Deleted user"**.
- **Apple:** if they signed in with Apple, the sign-in is revoked with Apple (`/auth/revoke`), using the token kept at sign-in or the code sent here. Needs the Sign in with Apple key in the admin panel; without it the account is still deleted.
- **Firebase:** a phone account's Firebase sign-in is removed too.
- **Afterwards:** every session of that account gets `401 ACCOUNT_DELETED` (`{ "success": false, "message": "This account has been deleted.", "code": "ACCOUNT_DELETED" }`): sign the person out. The same email, phone number, Google or Apple ID can sign up again as a brand-new account.

`403` for admin accounts (they are removed from the admin panel).

The uploaded profile photo (below) is deleted from storage too.

### `PUT /users/me/avatar` 🔒 (multipart)

Your profile photo (Dec 2026). Field `photo`: an image, at most 10 MB. The server puts it the right way up, crops it to a square, shrinks it to 640 × 640 and saves it as a JPEG with no camera data (no location). The photo you had before is deleted. **Response `200`:** `{ "data": { "user": User } }`, the same as `GET /auth/me`, with the new `avatar` (a `/media/...` address, or absolute when `MEDIA_BASE_URL` is set). Not an image, or a file that cannot be read as one: `400`.

Everyone who shares a group or a chat with you sees it: it is the `avatar` on members, senders, reactions, read receipts and so on. The admin panel's People list shows it too.

### `DELETE /users/me/avatar` 🔒

Back to initials: `avatar` becomes `null` and the file is deleted. **Response `200`:** `{ "data": { "user": User } }`.

### Phone sign-in with an SMS code (MSG91, Dec 2026)

Two calls, no SDK in the app: the server has MSG91 text the code and checks it with MSG91.

1. `POST /auth/phone/send` (or `/auth/phone/send-code`) with the number → MSG91 texts a code.
2. `POST /auth/phone/verify` (or `/auth/phone`) with the number and the code the person typed → signed in (account made the first time).

Both names of each step do the same thing: `/send` and `/verify` are the names in the iPhone app's spec (8 Dec 2026); `/verify` takes only `phone`, `code` and an optional `name` (no Firebase `idToken`).

A number proves nothing on its own: it counts only once the code texted to it comes back.

### `POST /auth/phone/send` · `POST /auth/phone/send-code`

```json
POST /api/v1/auth/phone/send-code
{ "phone": "+91 98765 43210" }
```

`phone` can be typed any way; a 10-digit Indian mobile gets `+91` (see "Phone number format"). Only countries set in the admin panel are open (India by default).

**Response `200`:** `{ "data": { "phone": "+919876543210", "length": 6, "expiresIn": 600, "retryAfter": 30, "resendAfter": 30 } }`: the number as the server keeps it (show it on the code screen), digits in the code, seconds until it expires, seconds before "Resend code" may be pressed (`resendAfter` and `retryAfter` are the same number under two names). Resending is the same call again; it sends a new code.

| Status | `code` | When |
| --- | --- | --- |
| `400` | `PHONE_INVALID` | Not a phone number (needs the country code unless it is an Indian mobile). |
| `400` | `PHONE_COUNTRY_NOT_ALLOWED` | Phone sign-in is not open for that country. |
| `429` | `OTP_COOLDOWN` | A code was sent less than 30 seconds ago ("Please wait 24 seconds before asking for a new code."); `retryAfter` / `resendAfter` say how long to wait. |
| `429` | `PHONE_RATE_LIMITED` | 5 codes to this number in the last hour (`retryAfter` / `resendAfter`), or 60 phone requests from one network. |
| `502` | `SMS_NOT_SENT` | MSG91 refused (our settings). Try again later. |
| `502` | `SMS_UNAVAILABLE` | MSG91 could not be reached. Try again in a minute. |
| `503` | `PHONE_LOGIN_NOT_CONFIGURED` | MSG91 is not set up yet (admin panel → Third-Party APIs → MSG91). |

### `POST /auth/phone/verify` · `POST /auth/phone`

Phone number sign-up and sign-in in one call.

| Body field | Type | Rules |
| --- | --- | --- |
| `phone` | string | the number the code was sent to |
| `code` | string | the 4–9 digits from the SMS |
| `name` | string | optional, up to 60 chars; only used when the account is created |
| `idToken` | string | only for an app that uses Firebase Phone Auth instead: the Firebase ID token, sent **instead of** `phone` and `code` |

```json
POST /api/v1/auth/phone
{ "phone": "+919876543210", "code": "482913" }
```

The server asks MSG91 whether the code is the one texted to that number (with `idToken`, it checks the token with Firebase and reads the number only from the token). Then:

- the account whose **SMS-confirmed** number this is signs in;
- if there is none, a new account is made: number confirmed, no email, no password.

A number someone only typed in Edit Profile is never matched: it was never proved. Its owner adds it with `POST /auth/phone/link` below.

**Response `200`** (same shape as `/auth/google`):

```json
{
  "success": true,
  "data": {
    "user": {
      "_id": "6755a1f0c2b9e3a1d4f0a111",
      "name": "",
      "email": null,
      "phone": "+919876543210",
      "verifiedPhone": "+919876543210",
      "needsName": true,
      "profileComplete": false,
      "emailVerified": true
    },
    "token": "<jwt>"
  }
}
```

A new account with no `name` sent has no username and `needsName: true`, and its owner gets `"name": ""` (here and from `GET` / `PATCH /auth/me`): show Complete Profile and ask for the name (`PATCH /auth/me` with `name` clears the flag). Other people see the stand-in name "Daizo user" until then. With a `name` of 2 or more letters, `needsName` is `false`.

| Status | `code` | When |
| --- | --- | --- |
| `400` | `OTP_WRONG` | "That code is not right. Please check it and try again." Not the code that was sent (or already used). Nothing is created. |
| `400` | `OTP_EXPIRED` | "That code has expired. Tap Resend to get a new one." Older than the expiry set in the panel (10 minutes by default). |
| `400` | `OTP_USED` | MSG91 says this code was already used: ask for a new one. |
| `400` | (none) | `phone` and `code` missing, or the code is not 4–9 digits. |
| `403` | `ACCOUNT_SUSPENDED` | The account was blocked in the admin panel. |
| `429` | `OTP_TOO_MANY` | 5 wrong codes in a row: ask for a new code. |
| `429` | `PHONE_RATE_LIMITED` | More than 10 sign-ins with one number, or 60 phone requests from one network, in an hour. `retryAfter` (seconds) is included for the per-number limit. |
| `502` | `SMS_UNAVAILABLE` | MSG91 could not be reached. Try again. |
| `503` | `PHONE_LOGIN_NOT_CONFIGURED` | Not set up yet (admin panel → Third-Party APIs → MSG91). |
| `401` / `503` | `PHONE_TOKEN_INVALID` / `PHONE_LOGIN_UNAVAILABLE` | Only with `idToken` (Firebase): a bad token, or Firebase unreachable. |

```json
{ "success": false, "message": "That code is not right. Please check it and try again.", "code": "OTP_WRONG" }
```

**Test numbers (App Store review):** numbers listed on the MSG91 card in the admin panel, as `+919999999999=123456`, get no SMS and always take their code. Give Apple one of them for review.

### `POST /auth/phone/link` 🔒

For someone already signed in another way (email, Google, Apple): confirm a number by SMS, then they can also sign in with it. First `POST /auth/phone/send-code`, then this with `{ "phone", "code" }` (or `{ "idToken" }` with Firebase), same as above.

**Response `200`:** `{ "data": { "user" } }` with `verifiedPhone` and `phone` both set to the confirmed number. Confirming a different number later replaces the old one.

`409 PHONE_IN_USE` when another account already signs in with that number. The code errors, `429` and `503` as for `/auth/phone`.

### Accounts without an email

Phone accounts have `"email": null`. Everything works for them except what needs an address: no welcome email, and **Forgot password** does not apply (they have no password; they sign in by SMS again). Emails the server would send them are simply skipped.

### Phone number format

Every phone number the server saves is `+<country code><number>` with no spaces, e.g. `+919876543210`. A 10-digit number starting 6–9 (or the same with a leading `0` or `91`) is taken as Indian and gets `+91`. Numbers saved before Dec 2026 are converted once when the server starts.

### `GET /auth/me` 🔒

Returns the authenticated user: `{ "data": { "user": { ... } } }`

Every user object the app gets about itself carries `username`, `phone`, `bio` and a computed `profileComplete` (true once a `username` is set; the phone number is optional since Dec 2026). `phone` is never included when other users are shown. Since Dec 2026 it also carries `email` (`null` for an account made by phone number), `verifiedPhone` (the number confirmed by SMS, used to sign in, or `null`) and `needsName` (see `/auth/phone`). `verifiedPhone` cannot be changed with `PATCH /auth/me`; only `/auth/phone/link` sets it.

### `PATCH /auth/me` 🔒

| Body field | Type | Rules |
| --- | --- | --- |
| `name` | string | optional, 2–60 chars |
| `username` | string | optional, 3–20 of `a-z 0-9 . _`; stored lowercase; unique |
| `phone` | string | optional, same rules as at register |
| `bio` | string | optional, up to 160 chars, `""` clears it |
| `currency` | string | optional, exactly `INR` | `USD` | `EUR` | `GBP` (anything else is `400`) |

Only the fields sent change; anything else (email included) is a `400`. A username someone else holds answers `409`.

**Currency (12 Dec 2026).** The user object the app gets about itself carries `currency` (`null` until the app sends one: it sends the phone's on the next open). Amounts are never converted; only the symbol and digit grouping change. Text the server writes about money uses the reader's currency: pushes and in-app notifications the recipient's saved one (rupees if none), budget and monthly-summary pushes the person's own, Tell Daizo answers and bill scan the request's `X-Currency: INR | USD | EUR | GBP` header (then the saved one, then rupees). Format: symbol then whole units, `₹1,00,000` / `$100,000`. Bill scan reads a bill in the person's currency and gives `amount: null` for any other. A group's own currency is not built yet.

**Response `200`:** `{ "data": { "user" } }`

### `GET /auth/invite-code` 🔒

The caller's personal invite code, shown on the Invite Friends screen: `{ "data": { "code": "SPLIX-ALEX-482" } }`. Created on the first request (`SPLIX-` + the first four letters of their name + three digits, unique) and permanent afterwards.

### `POST /auth/forgot-password`

| Body field | Type | Rules |
| --- | --- | --- |
| `email` | string | required, valid email |

Emails a 6-digit reset code. Answers `200 { "sent": true }` for unknown emails too.

### `POST /auth/verify-otp`

| Body field | Type | Rules |
| --- | --- | --- |
| `email` | string | required |
| `otp` | string | required, exactly 6 digits |

**Response:** a `resetToken` valid for 15 minutes, good for one password change.

### `POST /auth/reset-password`

| Body field | Type | Rules |
| --- | --- | --- |
| `resetToken` | string | required (from verify-otp) |
| `password` | string | required, min 8 chars |

Changes the password, burns the code (the token can't be used twice), marks the email verified and sends a "password changed" security email.

### Emails

All emails share one branded template (`backend/src/emails/layout.js`) and are sent through Resend when `RESEND_API_KEY` is set; without it they are printed to the server console. `node scripts/preview-emails.js` renders them to `backend/email-previews/` for checking the design.

---

## Home

### `GET /home`

Everything the dashboard needs in one call, aggregated across all of the caller's groups.

**Response `200`:**

```json
{
  "data": {
    "balance": { "net": 35.5, "youOwe": 84.5, "owedToYou": 120, "groupCount": 3 },
    "upcomingTrips": [
      { "_id", "name", "location", "startDate", "endDate", "memberCount", "status": "not-started" | "active" }
    ],
    "tasks": [{ "_id", "title", "priority", "dueAt", "status", "group": { "_id", "name", "groupType" } }],
    "recentExpenses": [
      { "_id", "description", "category", "amount", "date", "group", "paidBy": { "_id", "name" },
        "paidByMe", "yourShare", "owedToYou", "settled" }
    ]
  }
}
```

- `balance` counts **unsettled** splits only: `youOwe` is the caller's shares on expenses others paid, `owedToYou` is others' shares on expenses the caller paid, `net = owedToYou - youOwe`. `groupCount` is the number of groups with anything outstanding.
- `upcomingTrips`: trip groups with a `startDate` that have not ended (`endDate = startDate + totalDays - 1`), soonest first.
- `tasks`: the 5 most recently created tasks. `recentExpenses`: the 5 most recent expenses; `settled` means nothing is outstanding for the caller on that expense.

---

## Trips

### `GET /trips`

Every trip group the caller belongs to, with what the Trips tab needs, in a fixed number of queries.

**Response `200`:** `{ "data": { "trips": [ ... ], "stats": { ... } } }`

Each trip:

| Field | Meaning |
| --- | --- |
| `status` | `ongoing`, `upcoming`, `unscheduled` (no start date) or `past` |
| `daysUntil` | calendar days until it starts (upcoming only) |
| `dayNumber` | which day of the trip today is (ongoing only; the last day still counts as ongoing) |
| `startDate`, `endDate`, `totalDays`, `location` | `endDate = startDate + totalDays - 1` |
| `members` | populated `{ _id, name, email }` |
| `spend` | `{ total, yourShare, expenseCount }`; `yourShare` is the sum of the caller's own splits |
| `tasks` | `{ total, done }` |
| `nextTask` | the open task with the earliest due date, `{ _id, title, dueAt }`, or `null` |
| `counts` | `{ itineraryDays, stays, photos }`; cancelled stays are not counted |

Sorted: ongoing, then upcoming (soonest first), then unscheduled, then past (most recent first).

`stats`: `{ totalTrips, upcoming, daysTravelled, places, totalSpent }`. `daysTravelled` counts finished trips in full plus the elapsed days of ongoing ones; `places` is distinct locations; `totalSpent` is the caller's share across all trips.

---

## Groups

All group routes require auth, and all `/:groupId/...` routes require the caller to be a **member** of that group.

### `POST /groups`

Create a group. The creator becomes `createdBy` (the group admin) and the first member. A 13-character `inviteCode` (digits and capital letters without I, L, O, U; 65 bits) is generated automatically. Groups made before November 2026 keep their 8-character code, which still works.

| Body field | Type | Rules |
| --- | --- | --- |
| `name` | string | required, 2–80 chars |
| `description` | string | optional, ≤300 chars |
| `groupType` | enum | `home` \| `trip` \| `work` \| `event` \| `family` \| `couple` \| `study` \| `habits` \| `other` (default `trip`; `other` is "Start blank") |
| `lists` | string[] | optional. The lists the group's Tasks tab shows, in order, e.g. `["grocery","chore","bill"]`. 1–12 keys, each lower-case letters, digits and `_` (≤30 chars, starting with a letter), no key twice. Free strings, not an enum: `todo`, `grocery`, `chore`, `bill`, `repair`, `plant_pet`, `before_trip`, `packing`, `on_trip`, `work` are the ones the app uses today. Left out: `["todo"]` |
| `totalDays` | int | optional, 1–365 (trip length) |
| `startDate` | date | optional, trip groups only — first day of the trip |
| `location` | string | optional, ≤120 chars, trip groups only (e.g. `"Bali, Indonesia"`). Typed text; older app builds send this |
| `destination` | object | optional, trip groups only: `{ "countryCode": "IN", "stateCode": "RJ" }`, codes from `GET /places/countries` and `GET /places/countries/:code/states` (`stateCode` optional). Checked against the lists (`400 UNKNOWN_COUNTRY` / `UNKNOWN_STATE`); the group gets `destination` with the names filled in and `location` set to `"Rajasthan, India"`. Suggestions and the place search are then kept to that state (or country) |

**Response `201`:** `{ "data": { "group": { "_id", "name", "groupType", "totalDays", "createdBy", "members": [{ "_id", "name", "email" }], "inviteCode", ... } } }`

### `GET /groups`

List all groups the caller belongs to (members populated with `name`, `email`), newest activity first. Each group also carries the caller's outstanding money in it, so the Groups tab can show a balance per group:

| `balance` field | Meaning |
| --- | --- |
| `youOwe` | the caller's unsettled shares of other members' expenses |
| `owedToYou` | other members' unsettled shares of the caller's expenses |
| `net` | `owedToYou - youOwe` |

Only unsettled splits count, the same rule as the `balance` on `GET /home` and the Expenses tab's tiles. A group with no outstanding money has all three at `0`.

### `POST /groups/join`

| Body field | Type | Rules |
| --- | --- | --- |
| `inviteCode` | string | required, 8–16 letters or digits (surrounding spaces are trimmed); `400` otherwise, `404` when no group has it |

Adds the caller to the matching group and returns it.

### `GET /groups/invites/:code` 🔒

What an invite link leads to, for the app's Join screen, without joining:

```json
{ "data": { "invite": {
  "code": "A1B2C3D4",
  "group": { "_id", "name", "description", "groupType", "location", "startDate", "totalDays",
             "memberCount", "members": [{ "_id", "name", "avatar" }] },
  "invitedBy": { "_id", "name" },
  "alreadyMember": false
} } }
```

`members` holds at most six people; `memberCount` is the whole group. `invitedBy` is the group's admin. An unknown code is `404` with `"code": "INVITE_NOT_FOUND"`.

### Invite links

A group's invite link is `https://<host>/join/<code>`, where `<host>` is the API's public host (`PUBLIC_URL`, or the host the request came in on; the app learns the base from `GET /app/branding`). The server owns the format and serves two addresses outside `/api/v1` for it, which the Nginx in front passes through (`deploy/nginx`):

| Address | Does |
| --- | --- |
| `GET /join/<code>` | An HTML page: the group, who invited them, how many are in, an **Open in Daizo** button (Android: an `intent://` link that opens the app on its Join screen when installed; iPhone: `splix://join/<code>`), App Store and Google Play buttons for whichever of `APP_STORE_URL` / `PLAY_STORE_URL` is set (Android falls back to the APK link from App Updates), and the code to type into the app. A tap on a download button first copies the invite link, for "Paste to join". `404` page for an unknown code. Rate limited per address. |
| `GET /.well-known/assetlinks.json` | Android App Links: names the app's packages and the SHA-256 of its signing certificate (`ANDROID_PACKAGE`, `ANDROID_CERT_SHA256`), so a phone with the app opens the link in the app without asking. `ANDROID_PACKAGE` takes several names, comma-separated; the default lists `com.splity.app` and `com.daizo.app` (Android is moving to the iPhone app's name), and the first is the one the invite page's "Open in Daizo" button opens. |
| `GET /.well-known/apple-app-site-association` | iPhone Universal Links: names the apps (`IOS_APP_IDS`, `QRLU236DNK.com.daizo.app` by default) that open `/join/*` links directly. JSON, no redirect. |

On a phone with the app installed, Android opens the link straight in the app (`mobile/app.json` `intentFilters`, `scheme: "splix"`); the app also accepts `splix://join/<code>`. Signed out, the code is kept until the person signs in or registers, and the Join screen opens then. Once the app is on the Play Store, the page's fallback becomes the store listing (`TODO(store launch)` in `backend/src/views/joinPage.js`).

### `GET /groups/:groupId`

Group detail with populated members. `createdBy` is the admin's user id.

### `PATCH /groups/:groupId`

Body: `{ "lists": ["grocery", "chore", "bill"] }` (same rules as on create; nothing else can be changed here). **Admin only** (`403`, `code: "LISTS_FORBIDDEN"`). Changes which lists the Tasks tab shows and in what order. Tasks keep their `list`: taking a list off the tabs deletes nothing, adding it back shows its tasks again. Response: `{ "data": { "group" } }`. Every member's open app gets a `group:changed` socket event `{ groupId }`.

Every group comes back with `lists`. A group made before lists existed returns `["todo"]`.

### `POST /groups/:groupId/leave`

Leave the group. Fails (`400`) if the caller still has unsettled shares, owed either way.

Optional body: `{ "newAdminId": "<userId>" }`. When the **admin** leaves, the role is handed over: automatically if only one other member remains, otherwise `newAdminId` is required and must be a remaining member. Posts "X left the group" (and "Y is now the group admin") in the chat, notifies the other members, and emits the realtime event `group:member-left` `{ groupId, userId }`.

Group responses carry `admin` (the current admin's user id; falls back to `createdBy` for older groups) and `mutedBy` (ids of members who muted the group).

### `PATCH /groups/:groupId/members/:memberId/role`

**Admin only** (`403 ADMIN_ONLY`). Body `{ "role": "admin" | "member" }`: "Make group admin" / "Dismiss as admin". A group keeps at least one admin (`400 LAST_ADMIN`). Posts the change in the chat and emits `group:changed`. Since 12 Dec 2026 the member it is about (not the one who changed it, not the rest of the group, nobody when someone steps down themselves) gets a push and an in-app notification: title the group name, body "Rajeev made you an admin" / "Rajeev removed you as admin", push data `{ type: "group", groupId }` (the list entry is type `member`). Asking for what is already so changes and sends nothing. **Response `200`:** `{ "data": { "group" } }`

### `DELETE /groups/:groupId/members/:memberId`

**Admin only** (`403` otherwise). Removes a member. Fails (`400`) if that member has unsettled shares, or if the admin targets themselves. Posts "X was removed by Y" in the chat, notifies the removed person directly and the remaining members, and emits `group:member-left`.

### `DELETE /groups/:groupId`

**Admin only** (`403` "Only the group admin can delete this group"). Deletes the group for every member, with everything in it: chat messages, expenses (settled or not), tasks, reminders, itinerary days and AI jobs, gallery photos, attractions, stays, and the notifications about the group. Files behind gallery photos and chat attachments are removed from storage. It cannot be undone, and unsettled balances do not block it; the app warns the admin before calling it.

Response: `{ "success": true, "message": "Group deleted" }`. Afterwards every request for the group answers `404`. Each other member gets a "Group Deleted" notification with no group attached, and the realtime event `group:deleted` `{ groupId, name, deletedBy }` goes to everyone who has the group open so their screens can close.

### `PUT /groups/:groupId/mute`

Body: `{ "muted": true | false }`. Mutes or unmutes the group for the caller only. While muted, the caller gets no device pushes from this group, other members' reminders there do not ring on their phone (their own still do), and the group's calls do not ring; in-app notifications are still recorded. Response: `{ "data": { "muted": true } }`

### `PATCH /groups/:groupId/settings`

Admin controls (Dec 2026). Body: one or both of `{ "chatLocked": true | false, "callsDisabled": true | false }`; anything else is refused (`400`). Group admins only (`403`). **Response `200`:** `{ "data": { "group": Group } }`. Every group answer carries both (`false` by default).

Only a real change does anything. Each change posts a chat line with the admin's name:

| Change | Chat line | Push |
| --- | --- | --- |
| `chatLocked: true` | "Rishi turned off chat. Only admins can send messages now." | every member except the admin, unless they muted the group or have the chat open |
| `chatLocked: false` | "Rishi turned chat back on." | the same |
| `callsDisabled: true` | "Rishi turned off calls for this group." | none |
| `callsDisabled: false` | "Rishi turned calls back on." | none |

The socket event `group:settings` `{ groupId, chatLocked, callsDisabled }` goes to the group.

- **Chat off:** a member who is not an admin gets `403 { "code": "CHAT_LOCKED" }` from `POST /groups/:groupId/messages` and `/messages/upload` (before anything is stored). Admins can still send. Chat lines the server posts, and reactions, still work.
- **Calls off:** `POST /stream/call-start` and `POST /stream/call-event` with `event: "started"` answer `403 { "code": "CALLS_DISABLED", "message": "Sorry, this feature is disabled by your admin." }` for everyone, admins included: nobody rings and nothing is charged. A call already running can finish (`ended` still works).

Other members' email and phone number are never in any answer (Dec 2026): members, senders, payers, reactions and receipts carry `_id`, `name`, `avatar` and `lastSeenAt` only. Your own come from `GET /auth/me`.

### `PATCH /groups/:groupId/destination`

Body: `{ "destination": { "countryCode": "IN", "stateCode": "RJ" } }` (picked from the lists, `stateCode` optional) or `{ "location": "Jaipur, Rajasthan" }` (typed text, 2–120 characters; clears any picked destination). Sets or changes a trip's destination after the fact; the suggestions and the place search below, and the AI planner, work within it. Admin only (`403 DESTINATION_FORBIDDEN`), trip groups only (`400 TRIP_ONLY`). Response: `{ "data": { "group": Group } }`.

### `GET /groups/:groupId/suggestions/:type`

Suggested places at the trip's destination for the Stays (`type=stay`, hotels and guest houses) and Attractions (`type=attraction`, sights ranked with heritage sites, forts and temples first) tabs. Data comes from a places provider (Geoapify, OpenStreetMap data); the key is set in the admin panel under Third-Party APIs or as `GEOAPIFY_API_KEY`. Members only, trip groups only (`400 TRIP_ONLY`).

Where they look is the group's destination: a destination picked from the lists (`destination` on the group) is searched within that state's administrative boundary, or the country's when no state was picked, and its items carry no `distanceKm`; typed text (`location` only) is placed as a city and searched within its bounding box, nearest the centre first. One destination is looked up once per `PLACES_CACHE_HOURS` (24) and shared by every group going there, so cost grows with destinations, not with people. `?refresh=1` asks the provider again when the cached copy is older than ten minutes.

```json
{
  "data": {
    "configured": true,
    "type": "stay",
    "destination": { "text": "Jaipur", "resolved": "Jaipur, Rajasthan, India" },
    "reason": null,
    "fetchedAt": "2026-10-18T09:00:00.000Z",
    "items": [
      {
        "placeId": "51c0f4…",
        "name": "Hotel Pearl Palace",
        "category": "Hotel",
        "categoryKey": "accommodation.hotel",
        "emoji": "🏨",
        "address": "Hathroi Fort, Jaipur, Rajasthan, India",
        "lat": 26.91,
        "lon": 75.8,
        "distanceKm": 1.5
      }
    ],
    "addedPlaceIds": ["51c0f4…"],
    "provider": { "name": "Geoapify", "attribution": "Powered by Geoapify · © OpenStreetMap contributors", "url": "https://www.geoapify.com/" }
  }
}
```

`configured: false` (no key on the server): the app shows no suggestions. `reason` is `NO_DESTINATION` when the group has none and `UNKNOWN_DESTINATION` when the provider could not place it; both come with an empty `items`. `addedPlaceIds` are the suggestions already in the group's list. The provider's attribution must be shown wherever the items are.

| Code | HTTP | When | Extra |
| --- | --- | --- | --- |
| `PLACES_RATE_LIMITED` | 429 | More than 60 requests from one account in 15 minutes | |
| `PLACES_LIMIT` | 429 | The caller caused more fresh lookups today than `PLACES_USER_DAILY_CAP` (30) | `retryAfter` (seconds) |
| `PLACES_BUSY` | 503 | The provider is over its own allowance | |
| `PLACES_UNAVAILABLE` | 503 | The provider refused the key, failed or timed out, or the server-wide `PLACES_GLOBAL_DAILY_CAP` (400) is reached | |

Fresh lookups (cache misses and refreshes) are the only thing the caps count; reading a cached destination is free and unlimited.

### `GET /groups/:groupId/places/search?type=stay|attraction&q=palace`

Hotels (`type=stay`) or sights (`type=attraction`) whose name matches `q` (1–60 characters), within the trip's destination exactly as the suggestions above are. Same answer shape plus `query` (the name as typed); items come in the provider's order, best name match first, at most 10. Members only, trip groups only (`400 TRIP_ONLY`). A `q` of fewer than two letters is answered with an empty `items` and no provider call.

Each new name in a destination is one provider call, cached for `PLACES_CACHE_HOURS` and shared by everyone searching for it there, under its own caps: `PLACES_SEARCH_USER_DAILY_CAP` (150) per account and `PLACES_SEARCH_GLOBAL_DAILY_CAP` (2000) server-wide, both also settable in the admin panel.

| Code | HTTP | When | Extra |
| --- | --- | --- | --- |
| `PLACES_RATE_LIMITED` | 429 | More than 300 requests from one account in 15 minutes | |
| `PLACES_SEARCH_LIMIT` | 429 | The caller searched more new names today than the per-account cap | `retryAfter` (seconds) |
| `PLACES_BUSY` / `PLACES_UNAVAILABLE` | 503 | As for suggestions | |

**On Google Places (Dec 2026).** When the server has a Google Places key (admin panel → Third-Party APIs → Google Places, or `GOOGLE_PLACES_API_KEY`), the search asks Google first: Places API (New) **Autocomplete**, leaning towards the destination (its box, or 20 km round its centre), kept to its country when the destination was picked from the lists, hotels only for `type=stay` (towns and roads are dropped for `type=attraction`). At most 5 items, in Google's order. The answer has the same shape, with `provider: { name: "Google", attribution: "Google Maps", url }`; Google items carry `source: "google"`, `lat`/`lon` `null` (they come from the details call below) and `distanceKm` only for a typed city.

- Google's answers are **never cached** (Google's terms); every search is one Google call. The per-account search cap above still applies.
- Geoapify answers instead (its own items, cache and caps, as before) when Google fails, when Google refused the key (for 10 minutes; the log names the calling IP address), or when Google has had `GOOGLE_PLACES_DAILY_CAP` (3,000, admin panel) calls, searches and details together, in the last 24 hours.
- Optional `session`: the app's own Google session token (a UUID; 8–64 letters, digits, `-` or `_`), the same for every search of one typing session and for the details of the place picked. Without it the server keeps one per person and group (a new one after 3 minutes without searching, or after a pick).

### `GET /groups/:groupId/places/details/:placeId?session=<token>`

The place a member picked from a Google search: `{ "data": { "place": { placeId, name, address, lat, lon }, "cached": false } }`. Asks Google Place Details for only the name, address, location and ID, under the search's session token (`session`, or the one the server kept), which ends that session.

The coordinates are kept for 29 days (Google allows 30; nothing else is kept). A place someone picked in that time answers with no Google call: `cached: true`, `name` and `address` `null` (keep the search row's). Members only, trip groups only.

| Code | HTTP | When |
| --- | --- | --- |
| `PLACE_NOT_FOUND` | 404 | Google does not know this place ID |
| `PLACES_SEARCH_LIMIT` | 429 | The caller looked up more places today than the per-account search cap |
| `PLACES_UNAVAILABLE` / `PLACES_BUSY` | 503 | No Google key, Google refused it or failed, or the daily Google cap is reached |

### `GET /places/countries` and `GET /places/countries/:code/states`

The lists a trip's destination is picked from. `/places/countries` answers `{ "data": { "countries": [{ "code": "IN", "name": "India" }, …] } }`, every country by name with its ISO 3166-1 alpha-2 code. `/places/countries/IN/states` answers `{ "data": { "countryCode": "IN", "states": [{ "code": "RJ", "name": "Rajasthan" }, …] } }`, that country's states or provinces by name; `404` for a code not on the list. Both are served with `Cache-Control: private, max-age=86400`; the data ships with the server (the `country-region-data` package), so a change reaches every app build.

### `GET /groups/:groupId/balances`

Net money position per member plus suggested settlements.

```json
{
  "data": {
    "balances": [{ "user": { "_id", "name", "email" }, "net": 42.5 }],
    "settlements": [{ "from": { ... }, "to": { ... }, "amount": 42.5 }]
  }
}
```

`net > 0` → member is owed money; `net < 0` → member owes.

### `GET /groups/:groupId/contributions`

Fairness dashboard combining money (paid vs fair share) and effort (tasks done vs assigned).

```json
{
  "data": {
    "totalExpenses": 1240.5,
    "tasksTotal": 12,
    "tasksCompleted": 8,
    "score": 86,
    "statusLabel": "Mostly Fair",
    "headline": "...",
    "adjustmentsNeeded": 35.0,
    "me": { "expensesPaid": 400, "fairShare": 310, ... },
    "members": [
      {
        "user": { "_id", "name", "email" },
        "expensesPaid": 400,
        "fairShare": 310,
        "tasksAssigned": 4,
        "tasksDone": 3,
        "badge": "contributed-extra"
      }
    ]
  }
}
```

`badge` is one of `contributed-extra` | `balanced` | `owes-effort` | `owes-balance`.

---

## Expenses

### `GET /groups/:groupId/expenses`

List the group's expenses (`paidBy` and `splits[].user` populated). Each expense also has `createdBy`: the id of the person who added it (for "My expenses"), and `receipt`: the bill photo's link, or `null`. Response: `{ "data": { "expenses": [ ... ] } }`

### `POST /groups/:groupId/expenses`

| Body field | Type | Rules |
| --- | --- | --- |
| `description` | string | required, ≤200 chars |
| `amount` | number | required, > 0 and ≤ 10,000,000 |
| `paidBy` | ObjectId | required, must be a group member |
| `splitType` | enum | `equal` (default) \| `exact` |
| `participants` | ObjectId[] | for `equal`: who shares the cost (defaults to all members) |
| `splits` | `[{ user, amount }]` | for `exact`: per-member amounts, each 0 to 10,000,000 (must sum to `amount`) |
| `category` | string | optional, default `general`. Any lower-case key; the app's are `food`, `shopping`, `travel`, `stay`, `fun`, `utilities`, `health`, `education`, `rent`, `general`, `other` |
| `date` | date | optional |
| `receipt` | string or null | optional: the bill photo, as the link `POST /expenses/receipt` gave back (`https://...` or `/uploads/...`). Shown to every member |

**Response `201`:** `{ "data": { "expense": { ..., "createdBy": "<user id>", "receipt": "<link or null>", "splits": [{ "user", "amount", "settled" }] } } }`

### `GET /expenses/:expenseId`

Single expense detail, with `receipt` and `createdBy` (here populated: `{ _id, name, email }`).

### `POST /expenses/:expenseId/settle`

Mark a split as settled.

| Body field | Type | Rules |
| --- | --- | --- |
| `userId` | ObjectId | optional — omit to settle **your own** share; the payer can pass another member's id |

### `PATCH /expenses/:expenseId`

Change an expense.

- **Group expense** (Dec 2026): the **same body as `POST /groups/:groupId/expenses`** (`description`, `amount`, `paidBy` required; `splitType`, `participants` or `splits`, `category`, `date`), checked the same way. The shares are worked out again and balances follow. `category`, `date` and `receipt` left out stay as they were; `receipt: null` removes the photo. Only the person who added it (`createdBy`) or who paid (`paidBy`) can: anyone else gets `403`.
  - Once someone other than the payer has paid their share, the money (amount, payer, shares) cannot change: `409 { "code": "EXPENSE_HAS_PAYMENTS" }`. The description, category, date and bill photo still can. To change the money, undo the payment first (`POST /expenses/:id/reopen`) or add a new expense for the difference.
  - Its chat card updates (open chats get `message:updated`); someone taken off it loses their "you owe" notification.
  - **Response `200`:** `{ "data": { "expense": { ..., "paidBy": { "_id", "name", "email" }, "splits": [{ "user": { "_id", "name", "email" }, "amount", "settled" }] } } }`
- **Just me expense:** its own fields (`amount`, `description`, `category`, `date`, `paidWith`, `note`, `receipt`, `repeat`), all optional. Someone else's: `404`.

### `POST /expenses/receipt/scan` (multipart) — bill scan

Field `photo`: a photo of a bill (any image type, at most 10 MB). OpenAI reads it; the photo is **not stored** (held in memory, sent, dropped; OpenAI is asked not to keep it). Answer `200`:

```json
{ "success": true, "data": { "amount": 1180, "title": "Cafe Coffee Day", "date": "2026-12-08", "category": "food", "amountSource": "total" } }
```

- `amount`: the grand total in rupees, always a plain JSON number (`1180`, `1049.6`), never a string. When the grand total is not in the photo (cut off, folded, blurred), the server adds it up from the bill instead: the subtotal, or else the item lines, plus taxes and charges (GST, service charge, round-off...), minus discounts. OpenAI only copies the printed numbers; the sum is done on the server. `null` when there is nothing to add up, or when the bill is in another currency.
- `amountSource`: `"total"` (the printed grand total), `"added"` (added up as above: worth showing "Added up from the bill, please check"), or `null` when `amount` is `null`.
- `title`: the shop name, at most 60 characters. `date`: `YYYY-MM-DD` (never in the future). `category`: one of `food`, `shopping`, `travel`, `utilities`, `fun`, `health`, `education`, `stay`, `general`.
- Anything not found is `null`. A photo that is not a bill, or one OpenAI will not read, answers `200` with every field `null`: let the person type it in.
- Errors: no photo, or a file that is not a picture: `400`. More than the scans of a day (default 30 per person in 24 hours, "Bill scans per person, per day" on the OpenAI card): `429 { "code": "SCAN_LIMIT", "limit": 30 }`. OpenAI not set up or not reachable: `503 { "code": "SCAN_UNAVAILABLE" }`. Too few credits for the Wallet price `billScan` (3 at launch): `402 { "code": "NO_CREDITS", "needed", "balance", "feature": "bill_scan" }`, before the photo is sent. A scan that reads nothing, or fails, is given back.
- Each scan is logged without the photo or what was read (person, time, read or not, time taken, cost), kept 30 days; `scripts/assistant-costs.js` prints the cost per scan. To try one as a real account without the app: `docker compose exec api node scripts/try-bill-scan.js <email or username> [photo file in the container or https link]` (no photo: the newest receipt photo saved on that account).

### `DELETE /expenses/:expenseId`

Delete an expense.

---

## Chat messages

### `GET /groups/:groupId/messages`

Response: `{ "data": { "messages": [ ... ] } }`. Messages include system/activity entries (`type`) as well as plain `text` messages and `image` / `audio` / `file` messages with an `attachment` (see the upload endpoint below), with `sender` populated.

Everything added to a group also lands in its chat as an **activity card**: a message whose `sender` is the member who did it and which carries the thing itself, populated. The app draws each as a card that opens the item in its tab.

| `type` | Posted when | Carries |
| --- | --- | --- |
| `expense` | an expense is added | `expense` (with `paidBy`, `splits.user`) |
| `task` | a task is added | `task` (with `assignees`), and `assignees`: who the task was for when the card was posted (`[]` for nobody; missing on cards from before this field) |
| `task_done` | a task goes from open to done | `task`, and `assignees` as above. The `sender` is whoever completed it, who need not be an assignee. Reopening the task deletes the card |
| `reminder` | a shared ("Everyone") reminder is set | `reminder` (without `mutedBy` / `armedBy`) |
| `stay` | a stay is added | `stay` (with `bookedBy`) |
| `attraction` | an attraction is added | `attraction` (without `savedBy`) |
| `gallery` | photos or videos are uploaded to the gallery | `photos`: `[{ _id, imageUrl, thumbUrl, mediaType, durationMs, emoji, color, caption, createdAt }]`. Files picked together (same `batch`, see the photo upload) share one card |
| `system` | members join or leave, a stay changes status, the itinerary changes | `text` only |

A card goes when what it is about is deleted (an expense, task, reminder, stay or attraction). A deleted gallery photo or video comes off its card, and a card left empty goes. Stay status changes and itinerary days stay one-line `system` messages.

Socket events for the group chat (to everyone with the group open):

| Event | Payload | When |
| --- | --- | --- |
| `message:new` | `{ message }` | a message or card is posted |
| `message:updated` | `{ message }` | a message already in the feed changed: a `gallery` card gained or lost a photo, someone reacted, or a link preview card was added. Replace it by `_id` |
| `message:removed` | `{ groupId, messageIds }` | cards were deleted along with what they were about, or a `task_done` card because the task was reopened. Drop them |
| `message:deleted` | `{ message }` | "Delete for everyone" (below): the message stays as a placeholder |
| `message:receipts` | `{ groupId, receipts: [{ _id, receipt }] }` | to the **sender only**: some of their messages' ticks moved on (see Ticks below) |

### Ticks (Dec 2026)

Every message someone sends (and every card their action posts) carries `receipt`, the same for everyone in the feed:

| `receipt` | Ticks | Means |
| --- | --- | --- |
| `sent` | one grey | on the server, not yet on every member's phone |
| `delivered` | two grey | on every member's phone, not yet seen by all |
| `read` | two blue | every member has seen it |
| missing | two grey | sent before ticks existed (nothing was recorded); also missing on `system` lines |

Only members of the group when it was sent count; someone who leaves stops counting. A member's phone **has** a message when their app is connected as it is sent, connects later (socket), loads the chat (`GET /groups/:groupId/messages`), or (Android) shows its notification (`POST /notifications/chat-action` with `action: "delivered"`, or `POST /groups/:groupId/messages/delivered`). A member has **seen** it when they have the chat on screen as it is sent or open it later (the app's `chat:open` socket event), or press "Mark as read" on its notification (`POST /groups/:groupId/messages/read`).

Who is waited on is never sent to members (`readBy` is no longer in the feed either); the sender asks with Message info.

### `GET /groups/:groupId/messages/:messageId/info`

Message info, for **the sender only** (`403` for anyone else):

```json
{ "receipt": "delivered", "recorded": true,
  "read":      [{ "user": { "_id": "...", "name": "Ben" }, "at": "2026-12-11T10:02:00.000Z" }],
  "delivered": [{ "user": { "_id": "...", "name": "Cara" }, "at": "2026-12-11T10:01:10.000Z" }],
  "waiting":   [{ "user": { "_id": "...", "name": "Dev" } }] }
```

`read`: has seen it (newest first). `delivered`: their phone has it, not seen yet. `waiting`: not on their phone yet. A message from before ticks answers `recorded: false` and empty lists.

### `POST /groups/:groupId/messages/delivered`

A notification for this chat is now showing on the phone: everything waiting for the caller in this group counts as delivered. Answers `{ delivered: <how many messages changed> }`. (Android does this through `/notifications/chat-action`, which needs no session.)

### Reactions (Dec 2026)

`PUT /groups/:groupId/messages/:messageId/reaction` with `{ "emoji": "👍" }` sets the caller's reaction; `DELETE` on the same path takes it away. One per person: a new one replaces theirs. Only on `text` / `image` / `audio` / `file` messages that are not deleted (`400` otherwise), and the emoji must be exactly one emoji (skin tones, flags and family emoji count as one; `400` otherwise).

Both answer `{ message }` and push it to the group as `message:updated`. Messages carry `reactions: [{ user: { _id, name }, emoji, at }]` (missing when there are none). The sender gets a push ("Ben reacted 👍 to "Dinner at 8?"") unless it is their own reaction, they muted the group or they have the chat open. "Delete for everyone" removes the reactions too.

### Link previews (Dec 2026)

A `text` message whose words include a web link gets `linkPreview` a moment after it is sent (pushed as `message:updated`), for its **first** web link:

`{ url, kind: "web" | "youtube" | "instagram", title, description, siteName, image, imageWidth, imageHeight }`

`image` is the server's own small JPEG copy (≤600 px; YouTube 480×270), never the site's address, so members' phones never contact the site. A link whose page gives nothing keeps `linkPreview: { url }` with empty fields: draw no card and do not ask again. GIF messages (GIPHY links) never get one.

Links are found by the same rules the app underlines them: `http(s)://…`, `www.…`, or a bare name with a common ending (`daizo.in`, `goa.gov.in/visa`); a sentence's closing `.`, `,` or `)` is not part of the link (`backend/src/utils/links.js`, `mobile/src/utils/links.js`).

#### `GET /links/preview?url=<link>`

Signed in. Answers `{ preview }` (as above, or `null` when the page gives nothing to show). For messages sent before previews existed. Kept 7 days per link (a link with nothing to show: 1 hour).

- YouTube: YouTube's oEmbed (title, channel as `description`) and the video thumbnail.
- Instagram: the post page's own tags. Meta's oEmbed stopped returning thumbnails and author names on 3 Nov 2025, so it is not used; Instagram sometimes shows servers a sign-in page, and then there is no card.
- Everything else: Open Graph / Twitter tags, then `<title>`.

Only public `http` / `https` addresses on ports 80/443 are fetched; every address a name resolves to must be public (no `localhost`, private, link-local or cloud-metadata addresses), redirects are checked the same way (at most 4), 6 s per fetch, pages read up to 512 KB, pictures up to 5 MB. Errors: `400 LINK_NOT_PREVIEWABLE` (not a public web address), `429 LINK_PREVIEW_RATE_LIMITED` (150 per 15 minutes per person), `503 LINK_PREVIEW_BUSY` (try again shortly).

### `POST /groups/:groupId/messages`

| Body field | Type | Rules |
| --- | --- | --- |
| `text` | string | required, 1–2000 chars |
| `replyTo` | ObjectId | optional; the message being answered. Must be a `text` / `image` / `audio` / `file` message in the same group (`400` otherwise) |

A reply comes back with `replyTo` populated just enough to draw the quote: `{ _id, type, text, sender, attachment: { name, durationMs }, deletedAt }`.

### `DELETE /groups/:groupId/messages/:messageId`

"Delete for everyone". Sender only (`403` otherwise), and only for `text` / `image` / `audio` / `file` messages (`400` for system lines and activity cards).

The message is not removed: it stays in the feed as a placeholder with `deletedAt` set, `text` emptied and `attachment` null, so replies that quote it still resolve. Its file is deleted from storage, unless it is a photo the group gallery still lists. The updated message is returned and pushed to the group over the socket as **`message:deleted`** (`{ message }`).

### `POST /groups/:groupId/messages/upload`

Sends a photo, voice note or document into the chat. `multipart/form-data` with a single file field named **`file`**, any mimetype, max **10 MB** (`413` above that); the caller must be a group member.

| Body field | Type | Rules |
| --- | --- | --- |
| `file` | file | required |
| `text` | string | optional caption, ≤2000 chars |
| `durationMs` | number | optional; length of a voice note, so the app can show it without downloading the audio |
| `replyTo` | ObjectId | optional; as on the text endpoint |

An `image` message is also added to the group gallery (a photo row pointing at the same stored file, with no "added a photo" line or notification). The file is only deleted from storage once both the message and the gallery photo are gone.

The message `type` is taken from the file's mimetype: `image/*` → `image`, `audio/*` → `audio`, anything else → `file`. The file goes to the same storage provider as gallery photos (under `splix/groups/<groupId>/chat/`). The created message is returned and pushed to the group over the socket (`message:new`) like any other, and carries:

| `attachment` field | Meaning |
| --- | --- |
| `url` | the file itself |
| `thumbUrl` | small square preview for `image` messages; equals `url` otherwise |
| `name`, `mimeType`, `size` | as uploaded (`size` in bytes) |
| `durationMs` | voice notes only, `0` otherwise |
| `storageProvider` | `r2` or `local` (`cloudinary` on rows from before the move to R2) |

---

## Direct messages (one-to-one chat)

A conversation is between exactly two people. A new one can only be started with someone you share a group with; once it exists it stays open even if that group is left. Only the two participants can read or post (`403` otherwise).

### `POST /conversations`

Body: `{ "userId": "<the other person>" }`. Returns the existing conversation with that person, or creates it on first contact. A new conversation with someone you share no group with, or with an id that is no account, gets the same `403` ("You can only message people you share a group with"), so the answer never tells whether an id exists. Response: `{ "data": { "conversation": { "_id", "participants": [{ "_id", "name", "email", "lastSeenAt" }], "lastMessageText", "lastMessageAt" } } }`

### `GET /conversations`

The caller's conversations that have at least one message, newest activity first.

### `GET /conversations/:conversationId`

One conversation with participants populated (used when opening a chat from a push).

### `GET /conversations/:conversationId/messages`

Query: `limit` (default 50, max 200), `before` (ISO date, pages back through history), `after` (ISO date, catch-up after a reconnect). Returned oldest-first. Each message: `{ "_id", "conversation", "sender": { "_id", "name" }, "text", "createdAt" }`.

### `POST /conversations/:conversationId/messages`

Body: `{ "text": "..." }` (1–2000 chars, trimmed). The message is pushed live to both participants, and the recipient gets a device push (`data: { type: "dm", conversationId }`) unless they have that chat open.

### Realtime events (socket.io)

| Event | Direction | Payload |
| --- | --- | --- |
| `dm:new` | server → both participants | `{ conversationId, message }` |
| `dm:typing` | client → server | `{ conversationId, typing }` — relayed to the other person as `{ conversationId, userId, name, typing }` |
| `dm:open` / `dm:close` | client → server | `{ conversationId }` / none — marks the chat as on screen, which suppresses pushes for it |
| `dm:presence` | client → server (ack) | `{ conversationId }` → `{ online, lastSeenAt }` for the other person |

---

## Tasks

### `GET /groups/:groupId/tasks` · `POST /groups/:groupId/tasks`

Create body:

| Body field | Type | Rules |
| --- | --- | --- |
| `title` | string | required, ≤200 chars |
| `notes` | string | optional, ≤500 |
| `priority` | enum | `high` \| `med` (default) \| `low` |
| `assignees` | ObjectId[] | optional |
| `dueAt` | date \| null | optional |
| `subtasks` | `[{ _id?, title, done }]` | optional, ≤20. Each comes back with an `_id`; send it back on an edit and the subtask keeps it |
| `links` | `[{ title?, url }]` | optional, ≤10 |
| `source` | `{ message?, user?, text?, at? }` | optional — the chat message the task was created from |
| `list` | string | optional, a list key (see `lists` on the group). Default `todo`; a task from before lists existed also reads as `todo` |
| `quantity` | string | optional, ≤60, free text (`"2 kg"`) |
| `section` | string | optional, a key like `list` (`vegetables`, `dairy`, `shared`, `personal`), or `""` |
| `stage` | enum \| null | optional board column: `todo` \| `doing` \| `done`. A task on the `work` list starts in `todo` when none is sent; other lists start with `null` (not on a board) |
| `amount` | number \| null | optional, ≥0. Bills: rupees, display only |
| `alert` | object \| null | optional: `{ "kind": "timer", "minutes": 25 }` (1–600) or `null`. A reminder is not named here: create the task, then `POST /groups/:groupId/reminders` with `task`, and the server sets `alert` to `{ "kind": "reminder", "reminderId" }` itself |
| `quiet` | boolean | optional, create only, not stored. `true` adds the task without a chat card or a notification: for the starter items of a new group |

`GET /groups/:groupId/tasks?list=grocery` returns one list only (optional; `list=todo` includes tasks stored before lists existed).

Lists that are ticked all day, `grocery` and `packing`, never post chat cards or notifications, on create or on tick. Every other list behaves as before.

Task object, new fields: `list`, `quantity`, `section`, `stage`, `amount`, `alert`, `claimedBy` (`{ _id, name, email }` or `null`), `claimedAt`, `activeTimer` (`{ userId: { _id, name, email }, startedAt, minutes }` or `null`). "Ticked by Aman" is `completedBy.name` with `completedAt`, as before.

### `GET /tasks/my-day?tz=Asia/Kolkata`

My Day. Tasks from **all** the caller's groups that are due today in the time zone given (any status), or overdue and still open, **and** are assigned to the caller or to nobody. Sorted by `dueAt`, at most 300. `tz` is an IANA zone name; left out or unknown, `Asia/Kolkata` is used.

```json
{ "data": {
    "tasks": [{ "...the task as everywhere else", "group": { "_id", "name", "groupType" } }],
    "day": { "tz": "Asia/Kolkata", "start": "2026-12-02T18:30:00.000Z", "end": "2026-12-03T18:30:00.000Z" }
} }
```

Ticking from My Day is the ordinary `PATCH /tasks/:taskId`.

### `GET /tasks/:taskId`

Single task detail.

### `PATCH /tasks/:taskId`

Any subset of the create fields (except `quiet` and `source`) plus:

| Body field | Meaning |
| --- | --- |
| `status` | `open` \| `done` |
| `claimedBy` | "I'll bring it". The caller's own id to claim, `null` to give it back. Anyone in the group may claim a free item, only for themselves (`403 CLAIM_NOT_SELF`); an item someone else is bringing cannot be taken over (`409 CLAIM_TAKEN`, also when two phones tap at once); giving back is for the claimer, the task's creator or the group admin (`403 CLAIM_NOT_YOURS`). Sets and clears `claimedAt` |
| `alert` | as on create, and also `{ "kind": "reminder", "reminderId" }`, which must be a reminder set on this task (`400` otherwise). Changing `alert` does not delete a reminder: `DELETE /reminders/:id` does, and clears `alert` |
| `activeTimer` | `{ "minutes": 25 }` when a timer is started on the task, `null` when it is paused or stopped. The server fills in who (the caller) and `startedAt` (now). Cleared when the task is done; one that was never stopped is no longer returned five minutes after it should have ended |

`stage` and `status` follow each other. `stage: "done"` marks the task done; `stage: "todo"` or `"doing"` opens it again. `status: "done"` on a board card moves it to `done`; `status: "open"` on a card in `done` puts it back in `todo`. Sent together, `stage` wins. A task with `stage: null` stays off the board.

Marking a task done switches its reminders off (`enabled: false`, early ring included), so nothing rings for finished work. Reopening does not switch them back on: `PATCH /reminders/:id { "enabled": true }` does. Changing `assignees` moves a reminder that is for "the assignees" to the new people's phones.

**Socket:** every create, change and delete emits `task:changed` to the group's members: `{ groupId, taskId, action: "created" | "updated" | "deleted", task }` (`task` is the full task object; absent on `deleted`, and on the update a reminder makes to `alert`, where the app should read the task again).

Moving a task to `done` sets `completedAt` and `completedBy` (the caller, populated as `{ _id, name, email }`) and posts a `task_done` card to the chat; sending `done` for a task that is already done changes nothing. Moving it back to `open` clears both and deletes that card (`message:removed`). Any member may do either.

### `DELETE /tasks/:taskId`

---

## Reminders

A reminder rings as an alarm **on the phone**: the app hands it to the phone's own alarm clock, so it rings at the exact minute with the app closed or no signal. The server's part is to keep every phone's alarms in step with what is stored here (silent pushes, below) and to act as a backup at reminder time.

A reminder is one of three kinds:

| Kind | `group` | `scope` | Rings for |
| --- | --- | --- | --- |
| Shared | a group | `group` | every member of the group |
| Picked | a group | `people` | every member sees it; it rings only for the members in `people` and its creator (Dec 2026) |
| Private | a group | `me` | its creator only; nobody else can see it, and it gets no chat card |
| Personal | `null` | `me` | its creator only; it belongs to no group |

Reminder object, as returned by every endpoint here. It is written for the person asking, so two members can get different `muted` and `rings` for the same reminder:

| Field | Meaning |
| --- | --- |
| `_id`, `title`, `subtitle`, `remindAt`, `scope`, `repeatWeekly`, `icon`, `task`, `createdBy: { _id, name, avatar }` | as stored |
| `group`, `groupName` | the group's id and name; both `null` for a personal reminder |
| `enabled` | `false` means switched off for everybody |
| `muted` | the caller switched it off for themselves |
| `rings` | whether it rings on the caller's phone: `enabled`, not `muted`, the caller is in its `audience`, and it is not someone else's reminder in a group the caller has muted. A reminder aimed at the caller by name (they are an assignee, or one of the `people`) rings even in a muted group, like a mention. The app sets an alarm only when this is `true` |
| `audience` | `me` \| `assignees` \| `everyone` \| `people`: who hears it. `me` always goes with `scope: "me"`, `people` with `scope: "people"`; the other two with `scope: "group"` (everyone in the group **sees** the reminder; with `assignees` only the linked task's assignees are rung, or its creator when nobody is assigned) |
| `people` | for `scope: "people"`, who it is for: `[{ _id, name, avatar }]` (no email or phone). Only they are rung: the creator too only if they picked themselves (since 12 Dec 2026), and still sees and can edit it. `[]` otherwise |
| `earlyMinutes` | "Also ring 1 hour before": minutes ahead of `remindAt` it rings as well, or `null` |
| `earlyOf` | `null` on a normal reminder. The early ring is kept as a second reminder that copies the main one (same title, `subtitle` "In 1 hour", `remindAt` that much earlier) and carries the main one's id here. It appears only in `GET /reminders`, so phones set an alarm for it like any other; lists should show reminders with `earlyOf: null`. It cannot be edited (`400 EARLY_RING`): it follows the main reminder's time, audience, mute and on/off. Deleting it sets the main one's `earlyMinutes` to `null` |
| `repeatUntil` | for a weekly reminder in a trip with a start date, the end of the trip's last day; otherwise `null` (no end) |
| `firedAt` | when the server dealt with the current `remindAt`; `null` while it is still to come |

### `GET /groups/:groupId/reminders`

The group's shared reminders plus the caller's own private ones, soonest first.

### `POST /groups/:groupId/reminders`

| Body field | Type | Rules |
| --- | --- | --- |
| `title` | string | required, ≤200 |
| `subtitle` | string | optional, ≤200 |
| `remindAt` | date | required, not in the past (`400` "Pick a time in the future for the reminder") |
| `audience` | enum | optional: `me` \| `assignees` \| `everyone` \| `people`. `assignees` needs `task` (`400` otherwise) |
| `scope` | enum | optional, the older way to say it: `group` (= everyone) \| `me` \| `people`. `audience` wins when both are sent; with neither, everyone |
| `people` | ObjectId[] | with `scope: "people"`: the members it is for (≤200). Each must be in the group (`400 NOT_GROUP_MEMBER`); none at all is `400 NO_PEOPLE_PICKED` |
| `earlyMinutes` | int \| null | optional, 1–10080. Also ring this many minutes before. No early ring is set when that moment has already passed |
| `repeatWeekly` | boolean | optional |
| `icon` | string | optional Ionicons name, ≤40 |
| `task` | ObjectId | optional linked task; must be a task of this group. The task's `alert` becomes `{ "kind": "reminder", "reminderId" }` |

A shared reminder (`everyone` or `assignees`) posts a card in the group chat and notifies the other members ("Reminder Set"). A picked one posts the card too, but only its `people` are notified. A private one does neither. The early ring never posts a card of its own.

The group list (`GET /groups/:groupId/reminders`) leaves early rings out.

### `GET /reminders`

Every reminder that can ring for the caller, across all their groups, plus their personal ones. One-off reminders older than 30 days are left out. This is what the app syncs its alarms from.

### `POST /reminders`

Creates a **personal** reminder. Body: `title`, `subtitle`, `remindAt`, `earlyMinutes`, `repeatWeekly`, `icon` as above.

### `PATCH /reminders/:reminderId`

Any subset of `title`, `subtitle`, `remindAt`, `audience`, `scope`, `people`, `earlyMinutes`, `repeatWeekly`, `icon`, plus:

| Body field | Meaning |
| --- | --- |
| `muted` | boolean. The caller's own switch: off on their phone, still ringing for everyone else |
| `enabled` | boolean. Off or on for everybody |

Any member of the group may edit a shared reminder. Only its creator may change who it is for, `audience`, `scope` or `people` (`403` otherwise); making it private removes its chat card. A new `remindAt` must be in the future.

`scope: "people"` with no `people` keeps a picked reminder's list as it is; switching another reminder to `people` needs the list (`400`). Moving away from `people` clears the list.

Whoever it no longer rings for after an edit (a new audience, people, time or repeat) gets the silent push `{ type: "reminder-sync", action: "remove", reminderId }` and `reminder:changed`, and their "alarm set" mark (`POST /reminders/armed`) is cleared; those it rings for get `action: "upsert"`. The backup push and the in-app entry at the time are worked out from the reminder as it is then. A delete sends `remove` to everyone who had it. A task's reminder for its assignees follows the task: someone taken off it gets `remove`, someone given it `upsert`.

### `DELETE /reminders/:reminderId`

The creator, or the group's admin (`403` "Only the reminder creator can delete it" otherwise). Deleting a task deletes its reminders too. Deleting a reminder removes its early ring and sets the linked task's `alert` back to `null`.

### `POST /reminders/armed`

Body: `{ "ids": ["<reminderId>", ...] }` (≤500). The phone reports the alarms it has set. Only reminders the caller can see are recorded; the rest are ignored. See "At reminder time" below.

A report is forgotten when it can no longer be trusted: the reminder's time changes, the person signs out (`DELETE /notifications/push-token`), or a push token they have not used before is registered with `POST /notifications/push-token` (a new phone or a reinstall). The app reports again after its next sync.

### Silent pushes (keeping phones in step)

Whenever a reminder is created, changed, deleted, switched off, or its audience changes, the phones concerned get a **silent** push: no title or body, so nothing is shown, and the app's background task applies it.

| `data` | Sent to | The app |
| --- | --- | --- |
| `{ type: "reminder-sync", action: "upsert", reminder }` | everyone it rings for | sets or moves that alarm. `reminder` holds `_id, title, subtitle, remindAt, group, groupName, task, repeatWeekly, repeatUntil` |
| `{ type: "reminder-sync", action: "remove", reminderId }` | everyone it no longer rings for | drops that alarm |
| `{ type: "reminder-sync", action: "refresh" }` | one person | reads `GET /reminders` again. Sent on joining, leaving or being removed from a group, muting or unmuting one, and when a group is deleted |

Leaving or being removed from a group deletes that member's private reminders there.

The realtime event `reminder:changed` `{ groupId }` goes to the group's members for a shared reminder, and to the creator alone for a private or personal one (`groupId` is `null` for personal). One aimed at named members (`assignees` or `people`) also goes straight to each of them, and to anyone it was for before a change, so their phone sets or drops the alarm even if it is not following the group yet (each device gets it once). It carries no data: refetch.

### At reminder time

A timer in the API process (every 30 seconds) picks up reminders that have come due:

- everyone the reminder is for, except those who switched it off, gets an in-app notification ("Reminder", type `reminder`, `entityId` = the linked task if any);
- those it should ring for whose phone never called `POST /reminders/armed` get a visible push as a backup (`data: { type: "reminder", reminderId, groupId?, entityId? }`);
- a weekly reminder moves on seven days, until `repeatUntil`.

A reminder found more than 15 minutes late (the server was asleep, or the reminder predates this feature) is closed without telling anyone.

The timer is on by default when `NODE_ENV=production` and off otherwise; `REMINDER_SWEEP=on|off` overrides. Keep it off on any machine whose `.env` points at the live database.

---

## Calls

A group has one call, held by Stream (call type `default`, call id = the group id). The app joins it directly with Stream's SDK; this API hands out the token for that, and is told when a call starts and ends so the chat shows it and the other members' phones ring.

### `GET /stream/token`

A Stream token for the caller: `{ "data": { "apiKey", "token", "user": { "id", "name" } } }`. Valid for 24 hours; the app asks again when it expires.

### `POST /stream/call-event`

Body: `{ "groupId": "<groupId>", "event": "started" | "ended", "video"?: true | false }`. The caller must be a member of the group (`403` otherwise). The app sends `started` when it is the first to join the group's call and `ended` when it is the last to leave. Response: `{ "data": { "message" } }`, the chat card that was posted ("Asha started a call" / "Call ended").

`video` (with `started`) is whether the call began with the camera on. An app from before calls rang does not send it; the others are then told only that it is a call.

**`started` rings the group.** Everyone in it, except the caller and those who muted the group, gets:

- a silent, data-only push (a push with a title would be shown by Android itself and never reach the app):

  `data: { type: "call", action: "ring", groupId, groupName, callerId, callerName, video: true | false | null, text, at }`

  `text` is the sentence for a phone that cannot ring: "Asha started a group video call" (or "voice call", or just "call"). `at` is the server's time in epoch milliseconds; with the group it names the ring. The push is given up on after 45 seconds (as long as a phone rings), so a phone that was out of reach does not ring for a call long over;
- the realtime event `call:ring` with the same `data`, which is quicker while the app is open. A phone that gets both rings once.

An Android app that knows about calls rings like a phone call from it; an older build shows `text` as an ordinary notification instead (made by the app's background push task), which opens the group when tapped. A second `started` for the same group within 15 seconds is the same call and rings nobody again.

**iPhones ring through Apple.** An iPhone that registered a VoIP token (`POST /notifications/voip-token`) is sent the ring as an Apple **VoIP push** instead, straight to APNs (`apns-push-type: voip`, topic `<bundle id>.voip`, priority 10, expiring after 45 seconds), whose payload is the same `data`; the app shows it on iOS's own call screen (CallKit), also locked or swiped away. That phone's Expo token is skipped for the ring, so it rings once. If Apple refuses the VoIP push or cannot be reached, the phone gets the ordinary silent push after all. Apple drops an app that is sent VoIP pushes it does not ring for, so `ended` goes to an iPhone through Apple only when it was rung for that call within the last 55 seconds. Needs the Apple push key in the admin panel (Third-Party APIs → Apple push) or the `APNS_*` settings; without it every phone gets the Expo push as before.

**`ended` stops the ringing.** Every other member (muted or not) gets a silent push `data: { type: "call", action: "end", groupId, at }` (an iPhone: see above) and the realtime event `call:end` with the same `data`. A phone still ringing for that group stops and shows the call as missed; one that has not had the ring yet shows it as missed when it arrives. It also stops the call's bill (see below), as a hint the billing sweep checks against Stream.

### `POST /stream/call-start`

Body: `{ "groupId": "<groupId>" }`. Sent by the app just before it starts a call in an empty room (before it joins and before `call-event started`). Members only (`403`).

- While calls are free: `{ "data": { "billed": false } }`.
- Otherwise the caller pays the first block now: `{ "data": { "billed": true, "price", "blockMinutes" } }`, or `402 NO_CREDITS` (with `needed`, `balance`, `feature: "call"`), in which case the app must not join or ring anyone. `{ "billed": false }` also answers a second member starting at the same moment: they join the first one's call.

**How calls are billed.** Whoever starts a call pays `callBlock` credits for each started block of `callBlockMinutes` (see [Wallet](#wallet)); people who join pay nothing. Once a minute the server asks Stream which calls are live and charges each block as it starts. A live call the app never announced (an older build, or one that skipped `call-start`) is billed to whoever has been in it longest, if they are a member. A paid call Stream never showed within two minutes (the phone paid, then failed to join) has its first block given back.

When the payer cannot pay the next block, the server takes everyone out of the call through Stream (it removes them rather than ending the call: an ended call cannot be joined again, and the group keeps the same call id), posts "Call ended: not enough credits" in the chat and sends the usual `call:end` to the others. Realtime events:

- `wallet:call-low` `{ groupId, endsAt }`, to the payer, about 90 seconds before a block they cannot pay
- `wallet:call-ended` `{ groupId, reason: "no_credits", payerId }`, to the whole group, so every phone in the call lets go of it

---

## Itinerary

An itinerary is a list of **days**, each holding an ordered list of **activities**. A day's `dayNumber` is its position in the trip calendar (day N falls on `startDate + N - 1`), so deleting a day leaves a free number that a later create can fill. Activities are kept sorted by `time`; an activity with an empty or unreadable time sorts last.

Day object: `{ _id, group, dayNumber, title, date, activities: [{ _id, time, endTime, title, location, icon, note, done }], createdBy: { _id, name, email }, createdAt, updatedAt }`. Days planned by AI are ordinary days created by the member who asked for the plan; nothing marks them as AI.

**Progress.** An activity's `done` is its progress mark on the trip roadmap: `null` (the default) means the app follows the clock and shows the activity as done once its time has passed on the day's date; `true` means a member ticked it off; `false` means a member said it did not happen even though its time has passed. The server only stores the mark; what counts as "done" or "current" is worked out in the app, from the day's `date` and the activity's `time`/`endTime`.

Every write below (create, update, delete, the activity endpoints, and an AI plan being saved or rolled back) emits the realtime event `itinerary:updated` to the group. While AI is planning a group's itinerary, every write answers `409` with code `AI_GENERATING` ("AI is planning this itinerary. Try again in a moment.").

**Error codes.** Itinerary errors the app needs to branch on carry a `code` next to `message`, and some add extra fields at the top level of the error body:

| `code` | Status | Meaning | Extra fields |
| --- | --- | --- | --- |
| `AI_GENERATING` | 409 | A write was attempted while AI is planning this group's itinerary | |
| `DAY_DELETE_FORBIDDEN` | 403 | Caller is neither the day's creator nor the group admin | |
| `INVALID_TARGET_DAY` | 400 | `targetDayId` does not exist or belongs to another group | |
| `AI_TRIP_ONLY` | 400 | The group is not a trip group | |
| `AI_TRIP_DETAILS_REQUIRED` | 400 | Neither the group nor the request gives a destination and/or a number of days | `missing`: array of `'destination'` \| `'days'` |
| `AI_REPLACE_FORBIDDEN` | 403 | `replace` by someone who is neither the group admin nor the creator of every existing day | |
| `ITINERARY_EXISTS` | 409 | The group already has days and `replace` was not set | `dayCount` |
| `AI_ALREADY_RUNNING` | 409 | A plan is already being made for this group | `job` |
| `AI_LIMIT` | 429 | Daily cap reached (by default 5 per person and 3 per group in any 24 hours) | `retryAfter` (seconds), `scope`: `'user'` \| `'group'` |
| `AI_RATE_LIMITED` | 429 | More than 20 planning requests in 15 minutes from one account | |
| `AI_NOT_CONFIGURED` | 503 | The server has no `OPENAI_API_KEY` | |
| `AI_UNAVAILABLE` | 503 | The planner is switched off for now (a key or billing problem at OpenAI, or the server-wide daily cap) | |
| `AI_BUSY`, `AI_TIMEOUT` | 503 | AI chat only: OpenAI is busy or did not answer in time. The `message` is the fixed text in the table under `POST .../generate` | |
| `AI_CHAT_UNKNOWN_CHANGE` | 400 | Apply named a change id that is not in the suggestions | `unknown`: the ids |
| `AI_CHAT_NOT_FOUND` | 404 | No such suggestions for this member in this group | |
| `AI_CHAT_APPLIED` | 409 | These suggestions were already applied | |
| `AI_CHAT_EXPIRED` | 409 | The suggestions are more than an hour old | |
| `AI_CHAT_OUT_OF_DATE` | 409 | Every chosen change is about a day or activity deleted since | `skipped` |

### `GET /groups/:groupId/itinerary` · `POST /groups/:groupId/itinerary`

The itinerary belongs to trip groups. `POST` on any other kind of group answers `400` with code `TRIP_ONLY` ("Only trip groups have an itinerary."), and the app does not show the Itinerary tab there. `GET` still answers for every group, with whatever an older group already holds.

Create-day body:

| Body field | Type | Rules |
| --- | --- | --- |
| `title` | string | required, ≤120 |
| `date` | date \| null | optional |
| `dayNumber` | int | optional, 1–365. Omitted: one more than the highest existing number. Given: that exact number, which is how the app fills the gap a deleted day left. `409` "Day N already exists" when it is taken |
| `activities` | Activity[] | optional |

Activity object: `{ time?, endTime?, title (required, ≤200), location?, icon?, note?, done? (boolean | null) }`

Creating a day also posts "X added Day N · Title to the itinerary" in the group chat and notifies the other members ("Itinerary Updated", push `data: { type: "itinerary", groupId }`).

### `PATCH /itinerary-days/:dayId`

Update `title`, `date`, and/or replace `activities`. Each activity may carry its `_id`: an `_id` that belongs to this day is kept across the save, any other `_id` is ignored and the activity gets a new one. A kept activity also keeps its `done` mark unless the payload sets one. `dayNumber` cannot be changed.

### `DELETE /itinerary-days/:dayId`

The day's creator or the group admin; anyone else gets `403` `DAY_DELETE_FORBIDDEN` ("Only the group admin or the member who added this day can delete it."). The other days keep their numbers.

### `POST /itinerary-days/:dayId/activities`

Body: one Activity object (see above). Appends it to the day.

### `PATCH /itinerary-days/:dayId/activities/:activityId`

Edits one activity in place, and optionally moves it to another day. Any group member.

| Body field | Type | Rules |
| --- | --- | --- |
| `time`, `endTime` | string | optional, ≤20. An empty string clears the field |
| `title` | string | optional, 1–200 |
| `location` | string | optional, ≤200. An empty string clears it |
| `icon` | string | optional Ionicons name, ≤40 |
| `note` | string | optional, ≤300. An empty string clears it |
| `done` | boolean \| null | optional. `true` ticks the activity off, `false` marks it as not done although its time has passed, `null` hands it back to the clock (see Progress above) |
| `targetDayId` | ObjectId | optional. A day of the same group to move the activity to; it keeps its `_id` |

At least one field is required (`400` "Nothing to update"). Both days are re-sorted by time.

**Response `200`:** `{ "data": { "day": Day, "targetDay": Day | null } }`. `day` is the day named in the URL. `targetDay` is the day now holding the activity after a move, and `null` otherwise.

Errors: `400` `INVALID_TARGET_DAY` ("That day is not part of this itinerary."), `404` "Itinerary day not found", `404` "Activity not found", `409` `AI_GENERATING`.

### `DELETE /itinerary-days/:dayId/activities/:activityId`

### `POST /groups/:groupId/itinerary/generate`

Asks AI (OpenAI) to plan the itinerary of a **trip** group. Any member. Planning takes about a minute, so the request only checks and records the job and answers at once; the outcome arrives through the `itinerary:ai` event, a push, and `GET` on the same path.

The group's own `location`, `startDate` and `totalDays` always win. `destination`, `startDate` and `days` in the body are used only where the group has no value (a `location` shorter than 2 characters counts as none), with one exception: after a run that failed with `AI_BAD_DESTINATION` or `AI_REFUSED`, a `destination` in the body overrides the group's for the next run. Values taken from the body are saved on the group only after a plan has been saved, and without touching the group's `updatedAt`. At most 14 days are planned per run; for a longer trip AI plans the first 14.

| Body field | Type | Rules |
| --- | --- | --- |
| `destination` | string | optional, 2–120 chars, trimmed |
| `startDate` | date \| null | optional |
| `days` | int | optional, 1–14 |
| `groupSize` | int | optional, 1–1000; defaults to the member count. Planned for at most 50 |
| `travellers` | enum | required: `friends` \| `couple` \| `family_kids` \| `with_elders` \| `solo` |
| `interests` | enum[] | required, 1–9 of: `sightseeing` \| `food` \| `nature` \| `adventure` \| `shopping` \| `nightlife` \| `spiritual` \| `history` \| `relaxing` |
| `pace` | enum | required: `relaxed` \| `balanced` \| `packed` |
| `budget` | enum | required: `budget` \| `mid` \| `premium` |
| `transport` | enum | required: `own_car` \| `cab` \| `public_transport` \| `walking` |
| `arrivalTime`, `departureTime` | string \| null | optional, exactly `h:mm AM` or `h:mm PM` (e.g. `9:30 AM`) |
| `food` | enum \| null | optional: `vegetarian` \| `non_veg` \| `vegan` \| `jain` |
| `notes` | string | optional, ≤1000: must-do and avoid wishes. The most important input: every place named in it is looked up on Google and put in the plan |
| `dayStart` | enum | `early` \| `normal` (default) \| `late` |
| `accessibility` | enum | `none` (default) \| `limited_walking` \| `wheelchair` |
| `replace` | boolean | default `false`. Needed to plan over existing days. They are deleted only once a valid plan is ready, and they come back if saving it fails |

**Response `202`:** `{ "data": { "job": Job } }`

Job object: `{ _id, group, status: "running" | "done" | "failed", replace, requestedBy: { _id, name }, startedAt, finishedAt, dayCount, errorCode, errorMessage }`. `finishedAt`, `errorCode` and `errorMessage` are `null` until they apply.

Errors: `400` (validation), `AI_TRIP_ONLY`, `AI_TRIP_DETAILS_REQUIRED`, `AI_REPLACE_FORBIDDEN`, `ITINERARY_EXISTS`, `AI_ALREADY_RUNNING`, `AI_LIMIT`, `AI_RATE_LIMITED`, `AI_NOT_CONFIGURED`, `AI_UNAVAILABLE` (see the table above), and `402 NO_CREDITS` when the plan has a price (see [Wallet](#wallet)) the caller cannot pay. None of them creates a job or costs anything.

When the plan has a price, it is charged once the job is created and refunded automatically if the job ends in anything but a saved plan (any `errorCode`, a server dying mid-run, the group being deleted).

A finished plan posts one chat line ("X planned a N-day itinerary with AI", or "X replanned the itinerary with AI (N days)"), notifies the other members ("Itinerary Ready") and notifies the requester ("Your itinerary is ready"). A failed one notifies only the requester ("Could not create itinerary", with the job's `errorMessage`); `AI_CANCELLED` and `AI_STALE` notify nobody. All of these pushes carry `data: { type: "itinerary", groupId }`. Text written by AI only ever appears in itinerary days, never in chat lines or notifications.

A failed job carries one of these codes, and its `errorMessage` is always the fixed text shown:

| `errorCode` | `errorMessage` |
| --- | --- |
| `AI_UNAVAILABLE` | AI planner is unavailable right now. You can still add days by hand. |
| `AI_BUSY` | The AI planner is busy. Try again in a minute. |
| `AI_TIMEOUT`, `AI_STALE` | That took longer than expected. Try again. |
| `AI_REFUSED` | AI could not plan this trip. Check the destination and your notes, then try again. |
| `AI_BAD_DESTINATION` | AI did not recognise that destination. Correct it and try again. |
| `AI_TRUNCATED` | The plan came out too long. Try a more relaxed pace. |
| `AI_BAD_OUTPUT` | AI returned a plan we could not read. Try again. |
| `AI_CONFLICT` | The itinerary changed while AI was planning. Nothing was replaced. Try again. |
| `AI_CANCELLED` | Planning was cancelled. |
| `AI_FAILED` | Something went wrong while planning. Try again. |

`AI_CANCELLED` means the requester left or was removed from the group, or the group is gone. `AI_STALE` is a job whose server stopped mid-run: it is closed the next time anyone reads or starts a plan for the group, and from 3 minutes after it started it no longer blocks edits.

### `GET /groups/:groupId/itinerary/generate`

The state of AI planning for this group. Any member.

**Response `200`:** `{ "data": { "configured", "job", "lastPrefs", "destinationEditable", "serverNow" } }`

| Field | Meaning |
| --- | --- |
| `configured` | boolean: the server has an OpenAI key. When `false`, `POST` answers `AI_NOT_CONFIGURED` |
| `job` | the group's latest Job of any age, or `null` |
| `lastPrefs` | the body (without `replace`) of the caller's own latest request in this group, or `null`; lets the form reopen the way they left it |
| `destinationEditable` | boolean: a `destination` in the body would be used (the group has none, or the latest job failed with `AI_BAD_DESTINATION` or `AI_REFUSED`) |
| `serverNow` | server time of this response. Judge how old `finishedAt` is against this, never against the phone's clock |

### `POST /groups/:groupId/itinerary/ai/chat`

Talking to the AI planner about a trip that already has days: "Make day 2 lighter", "Swap the museum for a beach", "Add a dinner spot near the hotel on day 3". Any member of a **trip** group. One OpenAI call, answered in the same request: usually a few seconds, never more than about 30, so give this call a 40-second timeout. There is no job and no `jobId`. **Nothing is saved**: the itinerary changes only on Apply (below).

| Body field | Type | Rules |
| --- | --- | --- |
| `message` | string | required, 1–1000 chars, trimmed |
| `history` | `[{ role, text }]` | optional, up to 40 turns, `role` `user` \| `assistant`, `text` ≤4000. The conversation so far, oldest first, without `message`. The server keeps none of it and sends OpenAI the last 12 turns, each cut to 1,000 chars |
| `tz` | string | optional IANA time zone (`Asia/Kolkata`), so "today" and "tomorrow" are the member's. India when left out |

**Response `200`:** `{ "data": { "reply", "changes", "proposalId" } }`

| Field | Meaning |
| --- | --- |
| `reply` | plain text for the chat bubble, ≤600 chars, written by AI |
| `changes` | up to 20 suggested changes, in the order to show them (see below). Empty when AI suggests nothing |
| `proposalId` | names these suggestions for Apply; `null` when `changes` is empty |

A change: `{ id: "c1", action: "add" | "update" | "remove", dayId, dayNumber, dayTitle, activity: { _id?, time, endTime, title, location, icon, note }, before }`.

- `add`: `activity` is the new one (no `_id`), `before` is `null`.
- `update`: `activity` is how the activity will read, with its `_id`; `before` is how it reads now (`{ _id, time, endTime, title, location, icon, note, done }`).
- `remove`: `activity` and `before` are both the activity as it is now.
- A move to another day comes as a `remove` plus an `add`. Days themselves are never added, removed or renamed by chat; for a whole new plan the reply points to Replan with AI.

When the trip has no days yet, the answer is a fixed reply ("This trip has no itinerary yet. Plan it with AI first, then ask me to change it.") with no changes, and OpenAI is not asked. When AI could not make sense of the message, the reply is "Sorry, I could not work that out. Try saying it another way." with no changes (still `200`).

Messages are free; Apply is what costs credits. So that free messages cannot run up the OpenAI bill, each person can send 30 a day (owners change it in the admin panel, OpenAI card, "AI planner chat messages per person, per day"), each group 100, and the whole server 3,000. Someone who could not pay for an Apply gets `402 NO_CREDITS` straight away, before OpenAI is asked.

Errors: `400` (validation), `AI_TRIP_ONLY`, `409 AI_GENERATING`, `402 NO_CREDITS`, `429 AI_LIMIT` (`retryAfter`, `scope`: `'user'` \| `'group'`), `AI_RATE_LIMITED`, `503` `AI_NOT_CONFIGURED`, `AI_UNAVAILABLE`, `AI_BUSY`, `AI_TIMEOUT` (see the table above).

### `POST /groups/:groupId/itinerary/ai/chat/apply`

Writes suggestions to the itinerary. Only the member who got them, and only within an hour.

| Body field | Type | Rules |
| --- | --- | --- |
| `proposalId` | id | required: from the chat answer |
| `changes` | array | optional, 1–50: the changes to apply, as the chat returned them (or just `{ id }`). Only each one's `id` is read, so a change is always applied as the server suggested it. Left out, all of them are applied |

A change whose day or activity was deleted since is skipped; the rest are written. An updated activity keeps its `_id` and its `done` mark.

The price is `aiItinerary`, the same as one AI plan, charged once per Apply (see [Wallet](#wallet)): after the checks, before anything is written, and given back if writing fails. Applying the same suggestions again answers `409 AI_CHAT_APPLIED` and charges nothing.

**Response `200`:** `{ "data": { "applied", "skipped", "creditsUsed", "days" } }`. `applied` is how many changes were written, `skipped` is `[{ id, reason: "DAY_GONE" | "ACTIVITY_GONE" }]`, `creditsUsed` is what was charged (`0` while the price is 0), and `days` is the whole itinerary as it now stands (as `GET /groups/:groupId/itinerary` returns it).

It also sends `itinerary:updated` and posts one chat line, "X changed the itinerary with AI (N changes)". No push.

Errors: `400` (validation), `AI_CHAT_UNKNOWN_CHANGE`, `AI_TRIP_ONLY`, `402 NO_CREDITS` (nothing written; Apply can be tried again), `404 AI_CHAT_NOT_FOUND`, `409` `AI_CHAT_APPLIED`, `AI_CHAT_EXPIRED`, `AI_CHAT_OUT_OF_DATE`, `AI_GENERATING`.

### Realtime events (socket.io)

| Event | Direction | Payload |
| --- | --- | --- |
| `itinerary:ai` | server → the group's members, and the requester directly | `{ groupId, job }`. Sent when a job starts running, is done, or has failed (not for `AI_STALE`). The requester gets it twice, through the group's room and their own, because the creator of a brand-new group is not in its room yet. Merge by `job._id`, and never let a finished job go back to `running` |
| `itinerary:updated` | server → the group's members | `{ groupId }`. The itinerary changed, by hand or by AI. Carries no days: refetch with `GET /groups/:groupId/itinerary` |

---

## Photos (gallery)

### `GET /groups/:groupId/photos`

Response: `{ "data": { "photos": [ ... ] } }`, newest first. Each row is a photo or a video: `mediaType` is `image` (also on rows from before videos) or `video`, and a video has its length in `durationMs`.

### `POST /groups/:groupId/photos`

Add an emoji/colour placeholder tile. Pictures are added with the upload below; an `imageUrl` in this body gets a `400` (it used to accept any address, which loaded on every member's phone).

| Body field | Type | Rules |
| --- | --- | --- |
| `emoji` | string | optional, ≤8 |
| `color` | string | optional, hex `#rrggbb` |
| `caption` | string | optional, ≤200 |
| `taggedMembers` | ObjectId[] | optional |

### `POST /groups/:groupId/photos/upload`

`multipart/form-data` with a single file field named **`photo`** (and an optional `caption`). Only `image/*` mimetypes, max **10 MB** (`413` above that); the caller must be a group member.

Optional text fields, so that photos picked together make one chat card:

| Field | Rules |
| --- | --- |
| `batch` | 1–64 letters, digits, `_` or `-`, shared by every file of one pick. A file joins the `gallery` card that an earlier file of the same batch (same member, within 30 minutes) posted, and the card is pushed again as `message:updated`. Missing or malformed: the file gets a card of its own, as older app versions expect |
| `batchCount` | how many files the pick has (1–50). Only words the one notification sent per card ("added 3 photos") |

The image is sent to the configured storage provider and never written to the API server's disk. With the four `R2_*` variables set that is Cloudflare R2 (stored as uploaded under `splix/groups/<groupId>/`, with a 400px square JPG next to it for the grid); without them it falls back to the local `uploads/` folder, for development only.

The created photo carries:

| Field | Meaning |
| --- | --- |
| `imageUrl` | the full-size image: what the app downloads to the phone and shows full-screen |
| `thumbUrl` | a small square (400px) for the gallery grid |
| `storageProvider` | `r2` or `local` (`cloudinary` on rows from before the move to R2) |

Absolute URLs (`https://…`) are used as-is; relative ones (`/uploads/…`, `/media/…`) are relative to the API origin.

An R2 address is `MEDIA_BASE_URL/<key>`. Until there is a domain that is this server's `GET /media/<key>`, which needs no sign-in and answers `302` to a link signed for an hour (`404` when no bucket is set up). Image, audio and download clients follow the redirect.

### `POST /groups/:groupId/videos/upload`

A video for the gallery. `multipart/form-data` with:

| Field | Rules |
| --- | --- |
| `video` | file, required. Only `video/*` mimetypes, max **90 MB** (`413` "That video is too large (max 90MB)"); kept under the 100 MB a request may carry through Cloudflare's proxy |
| `poster` | file, optional. An `image/*` frame of the video that the phone makes; stored as the 400px square `thumbUrl`. One over 10 MB is left out (the video still uploads, with no `thumbUrl`) |
| `durationMs` | number, optional; the clip's length |
| `caption`, `batch`, `batchCount` | as on the photo upload |

The video is written to a temp file on the API server (not held in memory) and streamed to storage from there; the temp files are deleted either way. It is listed with the photos, as a row with `mediaType: "video"`, the file in `imageUrl`, the poster in `thumbUrl` (`""` when no poster was sent or it could not be read) and `durationMs`. Deleting it (below) removes the video and its poster. Response: `{ "data": { "photo": { ... } } }`, `201`.

### `DELETE /photos/:photoId`

Uploader only. Also deletes the image (or the video and its poster) from the storage provider, and takes it off its chat card.

### `POST /photos/bulk-delete`

Multi-select delete from the gallery.

| Body field | Type | Rules |
| --- | --- | --- |
| `photoIds` | ObjectId[] | required, 1–100 ids |

Same rule as the single delete, applied per photo: only the caller's own uploads are removed (and their images deleted from storage, and taken off their chat cards). Ids that belong to someone else, or don't exist, are skipped rather than failing the batch.

Response: `{ "data": { "deletedIds": [ ... ] } }` — the photos that were actually deleted.

### `POST /groups/:groupId/face-scan`

Face Scan: find the photos a person is in. `multipart/form-data` with a single image field named **`photo`** (same rules as the photo upload: `image/*`, max 10 MB): a selfie, or a picture of anyone. Members only; **30 scans per 15 minutes** per user (`429`, code `FACE_SCAN_RATE_LIMITED`). The picture is sent to the face engine (Amazon Rekognition, or our own face service; see below) and forgotten; it is never stored.

Response: `{ "data": { "width", "height", "faces": [ ... ], "pending", "threshold" } }`

| Field | Meaning |
| --- | --- |
| `width`, `height` | the picture's size, turned the right way up |
| `faces[]` | every face found in the picture, largest first (up to 6): its `box` (`[x1, y1, x2, y2]` as fractions of width/height) and its `matches[]` |
| `faces[].matches[]` | this group's photos showing the same person, best first (up to 300): `{ photo, similarity }`, the photo as `GET /groups/:groupId/photos` lists it and `similarity` 0..1 |
| `pending` | photos of the group the worker has not scanned yet (see below). The app polls the status and scans again once it reaches 0 |
| `threshold` | the similarity a match needed, 0..1: the admin panel's match level / 100 with Amazon Rekognition (default 0.9), `FACE_MATCH_THRESHOLD` with our own service |

Errors: `422` `FACE_NOT_FOUND` (nobody in the picture), `422` `FACE_SCAN_UNREADABLE` (the service could not read the file), `503` `FACE_SCAN_UNAVAILABLE` (no face engine set up, or it cannot be reached), `402` `NO_CREDITS` with `needed`, `balance`, `feature: "face_scan"` (too few credits for the Wallet price `faceScan`, 5 at launch; checked before the picture is sent anywhere). A scan that fails or finds no face is given back. The app sees the same answers whichever engine is on. iPhone HEIC pictures are fine: the server turns HEIC into JPEG before either engine sees it (gallery photos too, and HEIC gallery photos that failed before are scanned again once at start-up).

### `GET /groups/:groupId/face-scan`

Members only. `{ "data": { "enabled", "pending" } }`: whether Face Scan is on for this server, and how many of the group's photos still wait to be scanned.

#### Two engines: Amazon Rekognition, or our own face service (Dec 2026)

Face Scan uses **Amazon Rekognition** once its access key and secret are saved in the admin panel (Third-Party APIs → "Amazon Rekognition (face scan)"; or `AWS_REKOGNITION_ACCESS_KEY_ID` / `AWS_REKOGNITION_SECRET_ACCESS_KEY` / `AWS_REKOGNITION_REGION` (default `ap-south-1`, Mumbai) / `AWS_REKOGNITION_MATCH_THRESHOLD` (percent, default 90) on the server). Until then it uses our own face service as described below. No restart is needed either way.

With Rekognition:
- Each group has its own face collection in AWS, `daizo-group-<group id>`, made with the group's first scanned photo. A scan searches only that group's collection.
- The worker sends each uploaded image once (turned the right way up, JPEG, at most 1920 px on the long side) to `IndexFaces`, with the photo id as `ExternalImageId`; up to 30 faces per photo. The `faces` rows keep the face's box and AWS's face id (`awsFaceId`), no fingerprint; AWS keeps the face numbers, not the photo.
- A scan: `DetectFaces` on the picture, then one `SearchFacesByImage` per face (up to 6), each on a cut-out of that face.
- Deleting a photo (or an account's photos) deletes its faces in AWS; deleting a group deletes its whole collection. Both are best effort: if AWS cannot be reached the rows here still go, and the miss is logged.
- Every photo remembers which engine scanned it (`faceScan.engine`: `rekognition` or `opencv`). When the engine changes, the worker queues the photos the other engine scanned again, so the first time the key is saved every existing photo is scanned with Rekognition (about 1 US dollar per 1,000 photos). Removing the key switches back the same way.
- The admin panel's Test button lists one collection: it tells a wrong key apart from a user without Rekognition permissions.

The IAM user needs only these actions: `rekognition:CreateCollection`, `DeleteCollection`, `ListCollections`, `IndexFaces`, `DeleteFaces`, `DetectFaces`, `SearchFacesByImage`.

#### How Face Scan works (our own face service)

Every uploaded image goes once, in the background, through the face service (`face-service/` at the project root, a container next to the API): each face it finds gets a fingerprint, a unit vector of 128 numbers from the `sface-2021dec` model, kept in the `faces` collection with the photo and group ids and the face's box. No crop of any face is stored, only the numbers, and they go when the photo, the group or the uploader's account goes. The photo's `faceScan.status` tracks the work: `pending` → `running` → `done` (`faceScan.faces` is the count; 0 is a photo with nobody in it) or `failed` (after three tries; `faceScan.error` says why). Videos, emoji tiles and rows with no stored file are `skipped`.

A scan fingerprints the one picture sent and compares it with the group's stored fingerprints, a dot product each; a photo matches when its best face is at or above the threshold. Nothing outside the group is ever searched, and only the group's members may search it.

The worker is a loop in the API process (one copy, like the reminder sweep) that works while there is an engine (Rekognition keys, or `FACE_SERVICE_URL`); `FACE_SCAN_WORKER=off` keeps scans working but scans no uploads. Photos from before the feature are adopted at start-up and scanned after anything newer, so a burst of uploads only delays the tagging, never the API. Without Python, `node scripts/fake-face.js` stands in for the service in development (see the script).

---

## Attractions

### `GET /groups/:groupId/attractions` · `POST /groups/:groupId/attractions`

Attractions belong to trip groups. `POST` on any other kind of group answers `400` with code `TRIP_ONLY` ("Only trip groups have attractions."), and the app does not show the Attractions tab there. `GET` still answers for every group.

Adding one posts an `attraction` card to the chat; deleting it deletes the card.

Create body:

| Body field | Type | Rules |
| --- | --- | --- |
| `name` | string | required, ≤120 |
| `category` | string | optional, ≤60 |
| `rating` | number | optional, 0–5 |
| `distanceKm` | number | optional, 0–10000 |
| `emoji` | string | optional, ≤8 |
| `placeId` | string | optional, ≤255. The provider id when added from the suggestions; `409 PLACE_ALREADY_ADDED` if the group already has it |

### `POST /attractions/:attractionId/toggle-save`

Toggles the caller in/out of the attraction's `savedBy` list (bookmark).

### `PATCH /attractions/:attractionId`

Any subset of the create fields (`rating`/`distanceKm` also accept `null` to clear).

### `DELETE /attractions/:attractionId`

---

## Stays

### `GET /groups/:groupId/stays` · `POST /groups/:groupId/stays`

Adding one posts a `stay` card to the chat; deleting it deletes the card. A status change is still announced as a one-line `system` message.

Create body:

| Body field | Type | Rules |
| --- | --- | --- |
| `name` | string | required, ≤120 |
| `stars` | int | optional, 1–5 |
| `status` | enum | `pending` \| `confirmed` \| `cancelled` |
| `checkIn` | date | required |
| `checkOut` | date | required |
| `guests` | int | optional, 1–50 |
| `pricePerNight` | number | required, ≥ 0 |
| `amenities` | string[] | optional, ≤12 items |
| `address` | string | optional, ≤200 |
| `emoji` | string | optional, ≤8 |
| `placeId` | string | optional, ≤255. The provider id when added from the suggestions; `409 PLACE_ALREADY_ADDED` if the group already has it |

### `PATCH /stays/:stayId`

Any subset of the create fields (used e.g. to cycle `status`).

### `DELETE /stays/:stayId`

---

## Finding people, adding them, and invites that wait (Dec 2026)

Checked end to end by `npm run smoke:invites` (backend).

### `GET /users/search?q=<text>`

People whose **username starts with** the text (a leading `@` is ignored, two characters minimum, ten results). Never the asker, suspended accounts or panel staff. Usernames only: names, emails and phone numbers cannot be searched.

```json
{ "success": true, "data": { "users": [ { "_id": "...", "name": "Riya Shah", "username": "riyashah4821", "avatar": null } ] } }
```

### `POST /users/contacts`

Which of the phone's contacts are on Daizo. Body: `{ "phones": ["+91 98765 43210", ...], "emails": ["a@b.c", ...] }` (up to 1000 each, either may be left out). Numbers are compared by their **last ten digits**, so the country code and spacing do not matter; an email matches only an account that has verified it. Nothing sent is stored.

```json
{ "success": true, "data": { "matches": [ { "contact": "+91-98111-22233", "user": { "_id": "...", "name": "Kabir Mehta", "username": "kabir.m", "avatar": null } } ] } }
```

`contact` is the string exactly as the app sent it. Limited to 20 calls per 15 minutes per person (429 after that).

### `POST /groups/:groupId/members`

Any member adds someone who is already on Daizo. Body: `{ "userId": "<id>" }`. `201` with `{ group }` (members populated). The person gets a push **"You were added to "Flat 302""** (`data.type: "member"`, `data.groupId`), the other members get the usual "joined" notification, and the group's room gets `group:changed`.

- `409` they are already a member
- `404` no such person (or suspended), or the caller is not in the group

### `POST /groups/:groupId/invites`

Invite contacts who may not be on Daizo yet. Body: `{ "contacts": [ { "name": "Tara", "phone": "+91 90000 11122" }, { "email": "x@y.z" } ] }` (1 to 50). One answer per contact, in the same order:

| `status` | Meaning |
| --- | --- |
| `invited` | Remembered. Offered to them when they sign up with that number or address. Inviting again renews it. |
| `on_app` | An account has that number or address: `user` says who. Add them with `POST /groups/:groupId/members`. |
| `member` | That account is in the group already (`user` included). |
| `invalid` | Neither a phone number nor an email address. |

Invites are forgotten after 60 days. The server sends no SMS or email: the app still shares the invite link itself.

### `GET /invites`

The invites waiting for the signed-in person: sent to their phone number, or to their email once verified. Call it after sign-up, and again after a phone number is added in Edit Profile. Groups they are already in are left out; one invite per group.

```json
{ "success": true, "data": { "invites": [ { "_id": "...", "group": { "_id": "...", "name": "Flat 302", "groupType": "home", "memberCount": 2 }, "invitedBy": { "_id": "...", "name": "Kabir Mehta" }, "createdAt": "..." } ] } }
```

### `POST /invites/:inviteId/accept` · `DELETE /invites/:inviteId`

Accept joins the group and answers `{ group }`; the inviter gets a push "Invite accepted". Delete dismisses it ("Not now"); it is not offered again unless someone invites them again. Both answer `404` for an invite that is not the caller's.

---

## Notifications

Every in-app notification is also delivered as a device push (via Expo's push service) to each recipient's registered devices. The push carries `data: { type, groupId, entityId? }` — `entityId` is the expense/task id for `expense` and `task` notifications.

### `POST /notifications/push-token`

Register this device for pushes. Body: `{ "token": "ExponentPushToken[...]" }`. The token is moved off any other account it was registered to.

### `DELETE /notifications/push-token`

Unregister this device (call on logout). Body: `{ "token": "ExponentPushToken[...]" }`. Also forgets the VoIP token linked to it.

### `POST /notifications/voip-token`

iPhone: register this phone's Apple VoIP push token, through which incoming group calls ring (see "iPhones ring through Apple"). Body: `{ "token": "<hex>", "pushToken"?: "ExponentPushToken[...]" }`. `token` is the hex token PushKit hands out (64–200 hex characters); `pushToken` is the same phone's Expo token, when it has one, so that phone is not also sent the Expo ring. The token (and any entry linked to the same `pushToken`) is moved off any other account; an account keeps its 10 most recent. `400` for a token that is not hex.

### `DELETE /notifications/voip-token`

Unregister it (call on logout). Body: `{ "token": "<hex>" }`. Tokens Apple reports as no longer valid are dropped by the server itself.

### `GET /notifications`

The caller's notifications, newest first. Each carries `type`, `group` and, for `expense`, `task` and `support` notifications, `entityId` (the expense, task or support report id), which is what the app uses to decide where a tap leads.

### `PATCH /notifications/read-all`

Mark all as read.

### `PATCH /notifications/:notificationId/read`

Mark one as read.

### `DELETE /notifications/:notificationId`

Delete one.

### `DELETE /notifications`

Clear all.

---

## Support

Reports people send from Profile › Help & Support: a bug, an idea, trouble with a payment or their account, a member they want to report, or just a message. Each has a `category`, a `status` the admin panel moves it through (`open`, `in_progress`, `resolved`, `closed`) and a timeline of `events`, oldest first. The app is sent events of kind `reply` (an admin's answer, in `body`) and `status` (a change, with the new `status`), each with `byName` and `createdAt`. Admin-only notes and the priority never leave the panel.

Categories: `bug`, `feature`, `payment`, `account`, `abuse` (a member or group), `general`.

### `POST /support/reports`

Report a Problem. JSON, or `multipart/form-data` when screenshots come along.

| Field | Type | Rules |
| --- | --- | --- |
| `category` | string | required, one of the categories above |
| `subject` | string | required, 3–150 |
| `message` | string | required, 10–2000 |
| `platform`, `model`, `osVersion`, `appVersion`, `build` | string | optional, ≤40 each (`model` ≤60): what the phone says about itself |
| `screenshots` | file | multipart only; up to 3 images of 10MB each |

A person may send 10 reports in 24 hours; the next is `429` with code `SUPPORT_DAILY_CAP`. A fourth screenshot, or a file that is not an image, is `400` and nothing is stored.

**Response `201`:** `{ "data": { "report": { "_id", "category", "subject", "message", "attachments": [{ "url", "thumbUrl", "mimeType", "size" }], "status": "open", "device": { "platform", "model", "osVersion", "appVersion", "build" }, "events": [], "createdAt", "updatedAt" } } }`

### `GET /support/reports`

The caller's own reports, newest first, at most 50: `{ "data": { "reports": [ ... ] } }`.

### `GET /support/reports/:id`

One of the caller's reports, with its events. `404` for anyone else's.

### `POST /support/contact`

Contact Us: a report of category `general` with no screenshots, at the address older builds of the app use. Body `subject` (2–150) and `message` (5–2000), plus the phone fields above if the app has them; `name` and `email` are accepted and ignored.

**Response `201`:** `{ "data": { "report": { ... } } }`

### What the reporter is told

When an admin replies or changes the status, the reporter gets an in-app notification and a push of type `support` whose `entityId` is the report, so a tap opens it. Notes between admins and priority changes tell nobody.

### Admin panel

The queue lives under `/admin/support`, behind the panel's cookie session and the `support` permission module: read access to see, read-write to act. Nothing deletes a report; closing it keeps the record, and the rows go when the account that sent them is deleted.

| Endpoint | Does |
| --- | --- |
| `GET /admin/support/summary` | counts per status, plus `pending` (open + in progress) and `total` |
| `GET /admin/support/reports` | the queue, newest first: `page`, `limit`, `search` (the title, or the reporter's name or email), `status`, `category` |
| `GET /admin/support/reports/:id` | one report with its reporter, device, screenshots and full timeline |
| `PATCH /admin/support/reports/:id/status` | `{ "status" }`; tells the reporter |
| `PATCH /admin/support/reports/:id/priority` | `{ "priority": "low" / "normal" / "high" }`; tells nobody |
| `POST /admin/support/reports/:id/replies` | `{ "body", "internal" }`; a reply tells the reporter and moves an `open` report to `in_progress`; an internal note is seen by admins only |

---

## Wallet

Credits that paid features use up. A person's credits sit in two pots, shown as one `balance`:

- `free`: this month's free credits. Spent first; topped up to `monthlyFree` at the start of each month (UTC), and unused ones do not carry over. When an owner raises `monthlyFree` during a month, everyone gets the difference straight away (lowering it takes nothing back).
- `paid`: everything else (the one-time signup bonus, credits added by an admin, credits bought in the App Store or Google Play). Never expires.

A wallet appears the first time anything touches it, existing accounts included, with the signup bonus and this month's free credits. Nothing the app sends can add credits: these routes only read. Bought credits arrive from RevenueCat (see "Buying credits" below).

Paid features and their prices (credits, `0` = free; owners change them in the admin panel, Wallet). The launch numbers (9 Dec 2026) are the defaults: `monthlyFree` 100, `signupBonus` 50 (paid pot, so it never expires), `aiItinerary` 20, `callBlock` 5 per 10 minutes, `tellDaizo` 2, `billScan` 3, `faceScan` 5:

| Feature | Price | Paid by |
| --- | --- | --- |
| `ai_itinerary` | `aiItinerary` per plan, refunded when the plan fails; and `aiItinerary` per Apply of AI chat suggestions (the chat messages are free) | whoever asked for the plan, or applied the suggestions |
| `call` | `callBlock` per started `callBlockMinutes` | whoever started the call |
| `tell_daizo` | `tellDaizo` per Tell Daizo command (`/voice`, `/text`; after the free ones of the day if the OpenAI card gives any, 0 by default); given back when the command fails or does nothing (not heard, nothing to set) | whoever gave the command |
| `bill_scan` | `billScan` per bill photo; given back when nothing is read from it or the scan fails | whoever scanned |
| `face_scan` | `faceScan` per Face Scan search; given back when no face is found in the picture or the scan fails | whoever scanned |

When someone cannot pay, the request is `402` with `code: "NO_CREDITS"`, `needed`, `balance` and `feature`, and nothing is charged. The price is taken before the outside service is asked (OpenAI, AWS, the face service), so a refused request sends nothing anywhere: `{ "success": false, "message": "This needs 3 credits. You have 1.", "code": "NO_CREDITS", "needed": 3, "balance": 1, "feature": "bill_scan" }`. Every change to a balance sends the owner the realtime event `wallet:updated` `{ balance, free, paid }`.

### `GET /wallet`

`{ "data": { "wallet": { "balance", "free", "paid", "monthlyFree", "freeRenewsAt", "prices": { "aiItinerary", "callBlock", "callBlockMinutes", "tellDaizo", "billScan", "faceScan" } } } }`. `freeRenewsAt` is when this month's free credits are replaced.

### `GET /wallet/transactions`

The caller's history, newest first. Query `page` (default 1), `limit` (1–50, default 20) and `direction`: `in` for only the credits that came in, `out` for only those that went out, left out for both.

`{ "data": { "items": [{ "id", "type", "amount", "feature", "balanceAfter", "freeAfter", "createdAt" }], "total", "page", "pages", "totals": { "credited", "debited" } } }`

`totals` are all-time and cover the whole history, whichever `direction` and page was asked for: everything that came in and everything that went out, both as positive numbers, so `credited - debited` is the balance. A refund counts in `credited`; the charge it gives back stays in `debited`.

`type` is one of `bonus` (signup), `monthly` (free credits topped up; `amount` is the change, `freeAfter` what the pot now holds), `spend`, `refund`, `grant` and `deduct` (by an admin), `purchase` (bought in a store) and `store_refund` (the store refunded a purchase, its credits taken back). `amount` is signed. An admin's reason, and who they are, never reach the app.

### Buying credits (App Store and Google Play, through RevenueCat)

The app sells credit packs as **consumable** in-app products through RevenueCat. The app never tells this server about a purchase: RevenueCat does, with a webhook, and only then are credits added to `paid`. The app then sees the new balance through `wallet:updated` and `GET /wallet`.

What the app must do:

1. Sign in to RevenueCat with the Daizo account id, right after login and on every app start with a saved session: `Purchases.logIn(user._id)`. On logout: `Purchases.logOut()`. A purchase made under an anonymous RevenueCat id is matched only if that id was later linked to the Daizo id by `logIn`.
2. Buy with the normal RevenueCat purchase call. Product IDs must be the ones listed in the admin panel (for example `daizo_credits_100`).
3. After a purchase, wait for `wallet:updated` (or call `GET /wallet` again after a couple of seconds). The webhook usually arrives within seconds.

Server side (set by an owner in the admin panel, Third-Party APIs, "RevenueCat (buying credits)"):

- **Authorization header value**: a long random text, entered both here and in RevenueCat (Project settings > Integrations > Webhooks).
- **Credit packs**: `product_id=credits, ...`, for example `daizo_credits_100=100, daizo_credits_500=550`.
- **Test purchases add credits**: `1` while testing with TestFlight / Play test accounts, `0` once live.

Webhook URL for RevenueCat: `https://<server>/api/v1/webhooks/revenuecat` (`POST`, no app session; not blocked by the app-version check).

| Event from RevenueCat | What happens |
| --- | --- |
| `NON_RENEWING_PURCHASE`, `INITIAL_PURCHASE` of a pack | The pack's credits are added (`type: "purchase"`). The same store transaction is added once, however often RevenueCat sends it. |
| `CANCELLATION` with `cancel_reason: "CUSTOMER_SUPPORT"` (a store refund) | The pack's credits are taken back (`type: "store_refund"`), as many as are left, never below 0. |
| `REFUND_REVERSED` | The credits are added again. |
| anything else, `TEST`, a product that is not a pack, an id that is no Daizo account, a test purchase while test purchases are off | Nothing; answered `200` so RevenueCat does not keep resending. |

Answers: `200 { "data": { "result": "credited" | "refunded" | "ignored", "credits"?, "reason"? } }`; a wrong or missing Authorization header `401`; not set up in the panel yet `503 NOT_CONFIGURED` (RevenueCat retries later, so no purchase is lost).

### Admin panel

Under `/admin/wallet`, behind the panel's session and the `wallet` permission module: read access to see balances and history, read-write to grant and deduct. Prices and allowances are owners only. Co-admins can grant or deduct at most `coAdminGrantCap` credits at once, never on their own account, and owners' wallets are "not found" to them.

| Endpoint | Does |
| --- | --- |
| `GET /admin/wallet/summary` | the settings, credits held (`free`, `paid`, `wallets`), the last 30 days by type and feature, and `check`: balances whose history does not add up (should be empty) |
| `GET /admin/wallet/settings` | `{ "settings": { "prices": { "aiItinerary", "callBlock", "tellDaizo", "billScan", "faceScan" }, "callBlockMinutes", "signupBonus", "monthlyFree", "coAdminGrantCap", "updatedAt" } }` |
| `PUT /admin/wallet/settings` | owners only; the same fields, whole numbers. Applies to the next request |
| `GET /admin/wallet/transactions` | every change, newest first, with the person, the admin and their reason: `page`, `limit`, `type`, `feature` |
| `GET /admin/wallet/users/:id` | one person's `wallet` and paged `transactions` |
| `POST /admin/wallet/users/:id/adjust` | `{ "type": "grant" \| "deduct", "amount", "reason" (3–300), "requestId" (a UUID per press) }`. The same `requestId` is applied once. A deduction cannot take a balance below zero |

---

## Tell Daizo (voice commands, Dec 2026)

Someone says or types one command ("Aman ko Sunday 10 baje rent yaad dilao"). `/voice` and `/text` only answer with **drafts**; nothing is saved until the app calls `/commit` ("Set it"). Everything runs on **OpenAI**, with the same key as the trip planner (admin panel, Third-Party APIs, "OpenAI"); without it these routes answer `503 ASSISTANT_UNAVAILABLE`.

- Speech to text: `gpt-transcribe` (`/audio/transcriptions`). The group's member names (or the person's own name for Just me) go in `prompt`, so names are spelled as the group has them; the language is detected, not set.
- Understanding: `gpt-6.1-terra` (Responses API, low reasoning effort) with Structured Outputs: a strict JSON schema, so the answer always has the same shape. It gets today's date and time in `tz`, the members with their ids and the group's lists. Both `/voice` and `/text`.
- Both model names can be changed on the OpenAI card ("Tell Daizo and bill scan model", "Speech to text model"). The spec named `gpt-5-mini` and `gpt-4o-mini-transcribe`; OpenAI switches those off on 11 Dec 2026 and 26 Feb 2027 and names these two as their replacements.
- Nothing is kept on OpenAI's side by our request (`store: false`). OpenAI may still hold API data up to 30 days for abuse checks and does not train on it.

Credits: each `/voice` and `/text` command costs the Wallet price `tellDaizo` (2 at launch); `/commit` is free. It is taken before OpenAI is asked; with too few credits the answer is `402 { "code": "NO_CREDITS", "needed", "balance", "feature": "tell_daizo" }` (this replaced `NEED_CREDITS` on 9 Dec). A command that fails on our side, was not heard, or gave nothing to set is given back. The OpenAI card's "Free Tell Daizo commands per person, per day" (0 by default; the day is the person's own, from `tz`) makes the first ones of a day free; a `tellDaizo` price of 0 makes every command free.

### `POST /assistant/text`

```json
{ "text": "Aman ko Sunday 10 baje rent yaad dilao", "groupId": "<group id or empty>", "tz": "Asia/Kolkata", "source": "phone" }
```

`groupId` empty or left out = "Just me" / Home: then a group or person named in the command picks the group, or it is personal. `source` is `phone` (default) or `watch`. A group the person is not in: `403`.

### `POST /assistant/voice` (multipart)

Fields `audio` (m4a or webm, at most 2 MB and 30 seconds), `groupId`, `tz`, `source`. Over 2 MB or 30 seconds: `413` (`code: "AUDIO_TOO_LONG"` for length). The recording is held in memory only and dropped once OpenAI has turned it into text: it is never written to disk or storage. Silence answers `200` with no drafts and `spoken: "I didn't catch that. Please try again."`.

### Answer of both, `200`

```json
{
  "success": true,
  "data": {
    "transcript": "Aman ko Sunday 10 baje rent yaad dilao",
    "language": "hi-en",
    "drafts": [
      {
        "draftId": "d_Xk3...",
        "kind": "reminder",
        "summary": "Pay rent · for Aman · Sun 10:00 AM",
        "groupId": "g1",
        "title": "Pay rent",
        "remindAt": "2026-12-13T04:30:00.000Z",
        "alarm": true,
        "repeat": null,
        "for": [{ "_id": "u2", "name": "Aman Gupta" }],
        "list": null,
        "items": [],
        "amount": null,
        "paidBy": null,
        "split": null,
        "category": null,
        "description": null,
        "minutes": null,
        "taskId": null
      }
    ],
    "question": null,
    "spoken": "Theek hai, main Aman ko Sunday 10 baje yaad dila dunga."
  }
}
```

- `kind`: `reminder`, `task`, `list_items`, `expense`, `timer`. Only these come as drafts. "Today" questions and anything not understood come with `drafts: []` and the answer in `spoken`.
- `list_items`: `list` is one of the group's `lists` (`grocery` when it has one, else `todo`); `items`: `[{ title, quantity, section }]`.
- `expense`: `amount`, `description`, `category`; in a group also `paidBy` `{ _id, name }` (default the speaker) and `split` `{ type: "equal", participants: [ids] }` (default everyone). With no group it is a personal expense.
- `timer`: `minutes`, and `taskId` when it names an open task, else `title` for a new one.
- Times are worked out in `tz`. A reminder with no time is 9:00 AM; a time already past is moved to the next day. `remindAt` is ISO UTC.
- `for`, `paidBy` and `participants` are only ever members of that group; ids the model got wrong are dropped. When a name matches nobody or two people, `for` is empty and `question` says so ("Which Aman? Aman Gupta or Aman Shah").
- Drafts are kept for 10 minutes, for the person who asked only.

### `POST /assistant/commit`

```json
{ "draftId": "d_Xk3...", "edits": { "remindAt": "2026-12-13T05:30:00.000Z" }, "source": "watch" }
```

`edits` (all optional): `title`, `remindAt`, `repeat` (`daily`/`weekly`/`monthly`/`null`), `for` (member ids), `list`, `items`, `amount`, `paidBy`, `participants`, `category`, `description`, `minutes`. Saved the same way as the app's own screens, with the same permission checks. Answer `201`:

```json
{ "success": true, "data": { "created": { "task": { ... }, "reminder": { ... } } } }
```

| kind | Made |
|------|------|
| `reminder` | A task (`dueAt` = `remindAt`, assignees = `for`) and its reminder (`audience: "assignees"`, or `"me"` when it is only for the speaker), linked with `alert: { kind: "reminder", reminderId }`. With no group: a personal task and personal reminder. |
| `task` | A group task (assignees = `for`) or a personal task. |
| `list_items` | One task per item on that list; `created.tasks` holds them all (`created.task` is the first). |
| `expense` | The group expense (as `POST /groups/:id/expenses`) or a personal expense. |
| `timer` | The new task, or the existing one (`created.task`). The phone runs the timer. |

- Everything made carries `via: "phone"` or `"watch"` (tasks, reminders, expenses, personal expenses). `source` on a task is the older "made from a chat message" field and is unchanged.
- In a group, the usual chat card appears (reminder, task or expense card; grocery and packing items stay quiet as always), with `via` and `meta: { kind, taskId, reminderId, expenseId }` on the message, so the app can show it as a 🎙 card.
- The people it is for (not the speaker) get a notification "Rishi Mehta set a reminder for you" / "... set a task for you", body "Pay rent, Sun 10:00 AM", instead of the general one.
- The alarm data a phone gets for a reminder now also has `via` and `setBy` (the speaker's name), for "Set by Rishi 🎙 from his watch".
- An expired, already used or someone else's draft: `410 { "code": "DRAFT_EXPIRED" }`. A group the person has left since: `403`.

### Log and costs

Each command is logged without audio or words (person, time, kinds, success, time taken, audio seconds, speech-to-text and understanding cost in dollars), kept 30 days. On the server, `docker compose exec api node scripts/assistant-costs.js` prints the first 100 with their cost in rupees, and the average.

To try it as a real account without the app (drafts only, nothing saved; each counts as one of that account's commands):

- one typed command: `docker compose exec api node scripts/try-tell-daizo.js <email or username> "<command>" ["<group name>"]`
- a recording: `docker compose cp ./command.m4a api:/tmp/command.m4a`, then `docker compose exec api node scripts/try-tell-daizo.js <email or username> --audio /tmp/command.m4a ["<group name>"]`
- Rishi's four test commands with their cost: `docker compose exec api node scripts/try-tell-daizo.js <email or username> --rishi "<group name>"`

### Changing a trip's itinerary (11 Dec 2026)

Tell Daizo can change a trip's itinerary ("Instead of Panaji market on day 1, Burger Factory Cafe", "Add a late night party on day 2", "Any concert while we are there?"). Nothing is saved until the apply.

**Asking.** `/assistant/text` and `/assistant/voice` take two more fields:

- `focus: "itinerary"`: asked from the itinerary.
- `followUpId`: the `draftId` of the last itinerary draft, to answer its question or change it ("make it 8 PM instead"). Kept 30 minutes.

Without either, a request in a trip group still goes to the itinerary when it clearly is about it ("day 2", "itinerary", "instead of"), or when the general step decides it is. Only trip groups (`groupType: "trip"`).

Asking is free (no `tellDaizo` credits). But a member who could not pay for the apply gets `402 { "code": "NO_CREDITS", "needed", "balance", "feature": "ai_itinerary" }` before anything is asked, and there is a daily limit (the OpenAI card's "AI planner chats per person per day", 30 by default; then `429 AI_LIMIT`).

The answer is the usual Tell Daizo answer with one draft:

```json
{
  "draftId": "d_Xk3...",
  "kind": "itinerary",
  "reply": "Swapped Panaji market for Burger Factory Cafe on day 1 at 11:00 AM. Lunch moves to 1:30 PM.",
  "changes": [
    {
      "action": "replace",
      "dayId": "...", "dayNumber": 1, "activityId": "...",
      "before": { "title": "Panaji market", "time": "11:00" },
      "after": {
        "title": "Burger Factory Cafe", "time": "11:00", "durationMins": 150,
        "place": { "placeId": "ChIJ...", "name": "Burger Factory Cafe", "address": "18th June Rd, Panaji, Goa 403001, India", "lat": 15.4989, "lng": 73.8278 }
      }
    },
    {
      "action": "move",
      "dayId": "...", "dayNumber": 1, "activityId": "...",
      "before": { "title": "Lunch", "time": "13:00" },
      "after": { "title": "Lunch", "time": "13:30", "durationMins": 60 }
    }
  ],
  "suggestions": []
}
```

- `action`: `replace`, `add`, `remove`, `move`, `update`. `activityId` and `before` are `null` for `add`; `after` is `null` for `remove`. A `move` to another day has `after.dayNumber`. Times are 24-hour `"HH:mm"`.
- **Places are real.** Every place named is looked up on Google Places (Text Search). Not found: `place: null` and the name said is kept; never a made-up address. `place` is left out when no place was named.
- **A fuller day moves later activities.** When a change makes the day overlap, the activities after it that nobody asked to change move to just after it (to the next quarter hour), keeping their length, as extra `move` changes. Overlaps that were there before, activities marked done, and anything that would end after midnight stay where they are.
- **A question back:** `changes` and `suggestions` empty, the question in `reply` (also `question` on the answer). Send the answer with `followUpId`.
- **Open requests** give 3 to 5 `suggestions`, each `{ id, title, kind, when, dayNumber, place, why, url, imageUrl, changes }`:
  - `kind: "venue"`: from Google Places Text Search in the trip's city, ranked by rating, number of ratings and distance from that day's stops. `url` is the Google Maps page; `imageUrl` is `null`.
  - `kind: "event"`: from an OpenAI web search limited to the city and the trip dates. Each one links to a page the search itself read (`url`) and starts inside the trip dates; anything else is dropped. None found: no suggestions, and `reply` says so. The search is kept 6 hours per city and dates.
  - `when`: ISO with the offset (`"2026-12-19T22:30:00+05:30"`). `why`: "Fits after your 7:30 PM Dinner. Rated 4.2 on Google (21,000 reviews)". `changes`: what adding it does (an `add`, plus any later activity it moves).

**Applying.** `POST /assistant/commit` with `{ "draftId", "edits": { "changes": [...], "suggestionIds": ["s1"] } }`. `changes` is the list the app got (it is applied from the server's own copy; an empty list applies none of them); `suggestionIds` adds those suggestions. **Group admins only:** `403 { "code": "ITINERARY_ADMIN_ONLY" }` (the draft stays for an admin to apply). A suggestion id that was not offered: `400`.

- Costs the same as one AI replan (Wallet price `aiItinerary`), once per draft.
- Activities deleted since are skipped; with nothing left: `409 ITINERARY_OUT_OF_DATE`, nothing charged.
- All or nothing: if a write fails, the days are put back and the credits given back.
- One chat line, e.g. "Rishi changed day 1: Panaji market to Burger Factory Cafe", and the socket event `itinerary:updated`.
- Answer `201`: `{ "data": { "created": { "days": [ItineraryDay], "applied": 2, "creditsUsed": 20, "undoUntil": "<ISO>" } } }`.

**Undo.** `POST /groups/:groupId/itinerary/undo/:draftId` puts every day the change touched back exactly as it was (the same activities with the same ids). Within 24 hours, once; the member who applied it or any group admin (`403 ITINERARY_ADMIN_ONLY` otherwise). Gone or already undone: `404 { "code": "UNDO_EXPIRED" }`. Chat line "Rishi undid an itinerary change", `itinerary:updated`. Answer `200`: `{ "data": { "days": [ItineraryDay] } }`. The credits are not given back.

Activities added this way carry `placeId` (the Google place; Google allows keeping only the id). Their `location` is the short area ("Panaji, Goa").

### Whole days: the smart planner (12 Dec 2026)

Tell Daizo also adds, removes and plans whole days ("Add a day 3 with Candolim beach until sunset, then Deltin casino and Tito's Lane", "Add 2 more days", "Remove day 2", "Change day 1 completely", "Plan my whole trip, 4 days, bachelor party"). Same endpoints, same credits, same admins-only apply and undo as above.

- A day number after the last day means adding days up to it; Daizo never asks "day 1 or day 2". "Remove day N" moves the later days up and makes the trip shorter, with no AI planning.
- With no trip start date the days are planned as "Day N" with `date: null`, and `reply` says so.
- Every planned day passes the server's checks before it is shown: no overlaps (time + length + the real drive, from Google Routes, rounded up to 5 minutes, in `travelMins`), one area a day (no North Goa and South Goa on one day), sensible times (breakfast 8–10, lunch 12:30–2:30, dinner 7:30–10 PM, beaches in the morning or until sunset, clubs from 10 PM, casinos in the evening), "until sunset" ends at that day's real sunset, Google opening hours, at most 6 stops, the places named first. A day that fails goes back to the model once with the list of problems; what still fails is fixed in code.
- Places come from a web search over at least 5 sites (kept 7 days per city and trip style), ranked by how many sites recommend them and each checked on Google (open, rating, hours, position; under 4.0 stars dropped unless named). "Famous" food: 4.3 stars and 500 reviews or more. Events on the trip dates (kept 6 hours).

**Slow requests: a job.** A request that plans whole days (or anything taking more than about 7 seconds) answers `202 { "data": { "jobId": "j_..." } }` straight away. Ask `GET /assistant/jobs/:jobId` every 2 seconds:

`{ "data": { "status": "working" | "done" | "failed", "result": <exactly what /assistant/text returns, when done>, "message": <when failed> } }`

Only the person who asked can read it; kept 30 minutes; unknown: `404 JOB_NOT_FOUND`. Jobs are only used for builds that wait for them (`X-App-Build` 14 or more on Android, 43 or more on iPhone, or no build named); older builds get every answer directly, as before. A full trip usually takes 20–30 seconds, the first one for a city longer (the research).

**The draft** for whole days has these fields on top of the ones above (`changes` is still sent, for older builds):

```json
{
  "draftId": "d_...", "kind": "itinerary", "scope": "days",
  "reply": "Added day 3 with Candolim beach until sunset, Deltin Royale and Tito's Lane.",
  "trip": { "days": 3, "startDate": "2026-12-18", "endDate": "2026-12-20" },
  "days": [
    {
      "dayNumber": 3, "date": "2026-12-20", "title": "Beach and casino night", "status": "new",
      "activities": [
        { "activityId": "", "title": "Candolim Beach", "time": "10:30", "durationMins": 458, "travelMins": 15,
          "status": "new", "place": { "placeId": "ChIJ...", "name": "Candolim Beach", "address": "Candolim", "lat": 15.518, "lng": 73.762 },
          "why": "Calm sand and a great sunset" }
      ]
    }
  ],
  "removedDays": []
}
```

- `scope`: `"trip"` when the whole trip is planned again, else `"days"`. `trip` is left out when the trip's length does not change.
- `days`: only the days that change, as they will be. Day `status`: `new`, `replaced` (planned again) or `changed` (a later day moved up after a removal). Activity `status`: `new`, `same`, `moved` (with `from: { dayNumber, time }`) or `changed`; `activityId` is `""` for new ones.
- `removedDays`: the day numbers that go.

**Applying** it (`POST /assistant/commit` with the `draftId`) writes the stored plan in one go: the removed days go, later days move up, planned days replace theirs or are added, and the trip's length (`totalDays`, so the end date and the day count in the header) follows. `edits.changes` is not read for these drafts. If the itinerary changed since the plan was made: `409 ITINERARY_OUT_OF_DATE`, nothing charged. One charge (one AI replan), even for a whole trip. Chat line "Rishi added day 3 to the itinerary", "Rishi changed day 2", "Rishi removed day 2 from the itinerary" or "Rishi planned the whole trip again"; socket events `itinerary:updated` and, when the length changed, `group:changed`. The answer also has `trip`. **Undo** puts every day, the day count and the dates back.

### `POST /assistant/transcribe` (multipart, 12 Dec 2026)

Words from a voice note, for typing boxes (Plan with AI's "Anything else?"). Fields: `audio` (m4a and the other /voice types, up to 2 minutes and 5 MB) and `tz`. Answer `200 { "data": { "text": "..." } }`, always in English (Hindi or Hinglish is translated); `""` when nothing was heard. Nothing is saved, no AI action is run and no credits are used; at most 30 every 15 minutes per person (`429`). Too long: `413 AUDIO_TOO_LONG`; not audio: `400`; no OpenAI key: `503 ASSISTANT_UNAVAILABLE`.

## Quick-start example

```bash
# Register
curl -X POST http://localhost:4000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Alex K.","email":"alex@example.com","password":"secret123"}'

# Create a group (use the token from the previous response)
curl -X POST http://localhost:4000/api/v1/groups \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <token>" \
  -d '{"name":"Tokyo Getaway","groupType":"trip","totalDays":8}'

# Add an equal-split expense
curl -X POST http://localhost:4000/api/v1/groups/<groupId>/expenses \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <token>" \
  -d '{"description":"Airbnb","amount":320,"paidBy":"<userId>","splitType":"equal","category":"stay"}'
```
