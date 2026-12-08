Hi Rishi, Tell Daizo and buying credits are built on the server, and phone login now uses MSG91 (section 5). Full details with examples are in API.md ("Tell Daizo (voice commands, Dec 2026)" and "Wallet" → "Buying credits").

**1. Tell Daizo: 3 endpoints** (all need the normal login token)
- `POST /api/v1/assistant/text`: `{ text, groupId, tz, source }`. `groupId` empty = Home / Just me. `source` is `phone` or `watch`.
- `POST /api/v1/assistant/voice`: multipart, field `audio` (m4a or webm, at most 30 seconds and 2 MB), plus `groupId`, `tz`, `source`.
- Both answer with drafts only, nothing is saved: `{ transcript, language, drafts: [...], question, spoken }`. Each draft has a `draftId`, a `kind` (`reminder`, `task`, `list_items`, `expense`, `timer`), a ready-made `summary` line ("Pay rent · for Aman · Sun 10:00 AM") and the fields to show and edit.
- `POST /api/v1/assistant/commit`: `{ draftId, edits, source }` when the user taps "Set it". Answer `201 { created: { task, reminder, expense, tasks } }`. Drafts last 10 minutes.

**2. Where it differs from your spec** (please check these on your side)
- Voice items carry `via: "phone"` or `"watch"`, not `source`. Tasks already use `source` for "made from a chat message".
- Speech is Sarvam **Saaras v4** (Saarika is the older model). Language is detected by itself, Hinglish works.
- "What do I have today?" and anything not understood come back with `drafts: []` and the answer in `spoken` (for example "Aaj 3 kaam: ...").
- Two Amans in a group: `for` is empty and `question` says "Which Aman? Aman Gupta or Aman Shah".
- Chat cards: no new card type. The normal reminder / task / expense card appears, and the message has `via` and `meta: { kind, taskId, reminderId, expenseId }`, so you can show it as a 🎙 card. Old app versions still show a normal card.
- Alarm data for a reminder now has `via` and `setBy` (the speaker's name), for "Set by Rishi 🎙".
- The people a reminder or task is for get "Rishi Mehta set a reminder for you" instead of the general group notification.
- Grocery and packing items stay quiet in chat, the same as when they are added by hand.

**3. Errors to handle**
- `410 DRAFT_EXPIRED`: draft older than 10 minutes, already used, or someone else's. Ask them to say it again.
- `403`: not a member of that group (or left it since).
- `402 NEED_CREDITS`: the 50 free commands of the day are used up and there are no credits (or no price set yet).
- `413 AUDIO_TOO_LONG`: over 30 seconds.
- `503 ASSISTANT_UNAVAILABLE`: keys not set on the server yet.
- Silence: `200` with no drafts and `spoken: "I didn't catch that. Please try again."`.
- Every `/voice` and `/text` call counts toward the 50 free a day; "Set it" does not. A command that fails on our side is not counted against credits.

**4. Buying credits (RevenueCat)**
- Credit packs are **consumable** products. Credits are added only when RevenueCat tells our server; the app never adds credits.
- **Please call `Purchases.logIn(user._id)`** right after login and on every app start with a saved session, and `Purchases.logOut()` on logout. Without this we can't tell whose purchase it is.
- After buying, the new balance arrives with the `wallet:updated` event (or call `GET /wallet` again after a few seconds).
- New history types in `GET /wallet/transactions`: `purchase` and `store_refund`. `GET /wallet` prices now also have `tellDaizo`.
- **I need from you:** the product IDs of the credit packs and how many credits each gives (for example `daizo_credits_100 = 100`), and access to the RevenueCat project (or you add the webhook there; I'll send the URL and header value privately).

**5. Phone login now uses MSG91, not Firebase**
- No Firebase or MSG91 SDK needed in the app. Two calls:
  1. `POST /api/v1/auth/phone/send` `{ "phone": "+919876543210" }` → MSG91 texts the code. Answer: `{ resendAfter: 30, … }` (seconds). "Resend code" = the same call again, allowed after `resendAfter`.
  2. `POST /api/v1/auth/phone/verify` `{ "phone", "code" }` → `{ user, token }`, same as normal login. A new number gets a new account with an empty name, no username and `needsName: true`, so the app shows Complete Profile.
- These are the names from your spec. Every error has a `message` you can show as it is (for example "That code is not right. Please check it and try again." and "That code has expired. Tap Resend to get a new one.").
- Linking a number to an email / Google / Apple account: `send`, then `POST /api/v1/auth/phone/link` `{ phone, code }` (logged in).
- Errors to show: `OTP_WRONG`, `OTP_EXPIRED`, `OTP_USED` (400), `OTP_COOLDOWN`, `OTP_TOO_MANY`, `PHONE_RATE_LIMITED` (429, with `resendAfter`), `PHONE_INVALID`, `PHONE_COUNTRY_NOT_ALLOWED` (400), `SMS_NOT_SENT` / `SMS_UNAVAILABLE` (502), `PHONE_LOGIN_NOT_CONFIGURED` (503).
- India only for now. For App Store review we'll give Apple a test number with a fixed code (no SMS).
- The Firebase upgrade (Blaze) is no longer needed for phone login.

Real example answers come next, once the Sarvam and Claude keys are in our admin panel and the server is updated. I'll send them with the cost of each command.
