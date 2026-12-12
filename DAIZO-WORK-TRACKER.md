# Daizo work tracker (started 7 Dec 2026)

Everything Rishi asked for on 7 Dec, in the order we will do it.
We do one step at a time. A step is ticked only when it is really finished.

- [ ] = not done   - [x] = done   - [~] = started / waiting   - [-] = on hold, not needed now
- **Me** = Claude, **You** = Rajeev, **Rishi** = Rishi's side

Rishi's folder: `Downloads\Daizo for Rajeev - 7 Dec 2026 (v2, merged)`

---

## Open right now (9 Dec) — the short list

Live on the server (updated 9 Dec, 2dbcb12): Tell Daizo on OpenAI (works, checked live), bill scan, editing group expenses, Rishi's phone-login names, Rekognition face scan code, buying credits (RevenueCat), MSG91 phone login, delete account, Sign in with Apple. Face scan, MSG91, RevenueCat and Apple stay switched off until their keys are in the admin panel.

**You, now**
- [x] Commit, push and put Step 15 on the server (9 Dec)
- [x] Run Rishi's 4 commands live (9 Dec): all right, about Rs 0.14 each
- [ ] Send Rishi `MESSAGE-TO-RISHI-4.md` + the live results (and 2 + 3 if not sent yet)
- [x] One bill scan on the server (9 Dec): about Rs 0.31 per scan ($0.0036, 3,392 / 44 tokens, mostly the picture), 5.4 s. That photo (the Tea receipt) was not read as a bill, so every field came back empty, as it should
- [ ] One scan of a real bill, to see the amount, shop, date and category come out right (add a bill photo to a Just me expense in the app, then run the same command again)
- [-] On hold (10 Dec, your call: login stays email + code; the app hides phone login): MSG91 AuthKey + test number. Only if phone login comes back
- [ ] Apple: try our .p8 in "Sign in with Apple (account deletion)"; fill "Apple push (iPhone calls)"
- [ ] Face scan: AWS account is made (9 Dec). Next: a user that may only use Rekognition, its access key in the admin panel card "Amazon Rekognition (face scan)", the AWS AI opt-out (Step 14)
- [ ] GitHub: make the repo private
- [x] Server updated 10 Dec (assetlinks.json shows com.daizo.app + com.splity.app with EE:44 checked live): git pull + docker compose up -d --build (b8d3352: receipt, HEIC Face Scan, both package names), and in backend/.env ANDROID_PACKAGE=com.splity.app,com.daizo.app + ANDROID_CERT_SHA256 (release SHA-256) so invite links open the Android app

**Waiting on Rishi**
- [-] On hold (10 Dec, email login only): MSG91 KYC, template ID, funds
- [ ] Credits: pack product IDs + credits each, RevenueCat access, `Purchases.logIn(user._id)` in the app, price of a voice command after 50 free
- [ ] Daizo Plus: subscription product IDs, what Plus unlocks, the free limits (he will send)
- [ ] Apple: is "Sign in with Apple" ticked on key 5QJMAWT5T2; is his push key the same; send `authorizationCode` on Apple sign-in
- [ ] Build the phone screens (send + verify), bill scan and expense edit screens; point Tell Daizo at the server
- [ ] Privacy policy lines: OpenAI keeps API data up to 30 days for abuse checks (Tell Daizo, bill scan); face data with AWS
- [ ] Answers to `MESSAGE-TO-RISHI-1.md`

**Me, as soon as I can**
- [x] Real Tell Daizo answers + cost per command (9 Dec, text for Rishi given in chat)
- [ ] **Later (you said 9 Dec, "remind me later"): speed up Tell Daizo.** Live it takes 3 to 9 seconds, Rishi wants about 3. The model barely thinks (130 to 160 output tokens), so measure first: log OpenAI's own time, run the test 2 to 3 times. Then a "Tell Daizo thinking" none / low switch on the OpenAI card (switch back any time), and give the model the coming week as a list so dates stay right without thinking. Compare the same commands plus harder ones before choosing.
- [-] On hold (10 Dec, email login only): check phone login live
- [x] Build Amazon Rekognition face scan (built 8 Dec; switches on when the AWS key is in)
- [x] Rishi's 9 Dec asks (Step 15)
- [~] Android app build (Step 12): build 29 APK/AAB done 10 Dec (versionCode 5); phone test + hand back (Step 13) left
- [ ] Google sign-in on Android: Android OAuth client (com.splity.app + release SHA-1) in Google Cloud project #767903745715 (not Firebase); you are doing it with me 10 Dec

---

## The steps, in order

### URGENT (Rishi, 7 Dec night): Apple review blockers
Rishi submits the iPhone app to Apple tonight; Apple rejects it without these.
- [x] Me: `DELETE /api/v1/users/me` (delete account): profile, links and own things go; removed from groups; shared expenses keep their amounts as "Deleted user"; Apple revoke; Firebase phone sign-in removed; same email/phone can sign up again
- [x] Me: `POST /auth/apple` to Rishi's body: `fullName` (text or Apple's object), `email` accepted but not used (taken from Apple's token), `authorizationCode` kept for revoking, accounts with no email allowed
- [x] Me: admin panel entry "Sign in with Apple (account deletion)" for the key that revokes
- [x] Me: 694 server tests pass; real JSON answers captured (local test run) in `MESSAGE-TO-RISHI-2.md`
- [x] Commit and push (your OK, 7 Dec, b0f1314)
- [x] You: put it on the server: `git pull` + `docker compose up -d --build` (7 Dec)
- [x] Me: checked live 7 Dec: new Apple rules answer, `DELETE /users/me` answers 401 without a session. Not tried with a real account on the live server (that needs a real sign-in; Rishi's app test will do it)
- [ ] You: admin panel, "Sign in with Apple (account deletion)": try our .p8 (Key ID 5QJMAWT5T2, Team QRLU236DNK); if Apple says no, Rishi makes a key with Sign in with Apple ticked
- [ ] You: send Rishi `MESSAGE-TO-RISHI-2.md` (Google iPhone ID is in it)
- [ ] Ask Rishi what the MSG91 link is for (he cancelled MSG91 this morning)

### Step 1. Send Rishi our questions (before building anything)
Rishi asked: "If something won't work as written, tell me before building."
- [x] You: answer the questions only you know (done 7 Dec: Home cards back, not on Play Store yet, ask Rishi about payments, Rishi upgrades Firebase)
- [x] Me: write the message: `MESSAGE-TO-RISHI-1.md`
- [ ] You: send it to Rishi
- [ ] You: paste his answers here when they come

### Step 2. Put Rishi's copy of the app into our code
His copy is our 5 Dec app plus his new work (mic button, Apple Watch app, iPhone alarm fix, new logo).
It is missing our changes from this morning (grouped chat notifications, "No account? Sign up", photo swiping, 4 Home buttons).
- [x] Me: take his copy, add this morning's changes back on top (done 7 Dec, no clashes)
- [x] Me: bring back the 3 Home cards (old "My Day" card, "Today" card, "Next reminder") (your answer, 7 Dec)
- [x] Me: switch on Google login on iPhone (`GOOGLE_SIGNIN_READY_IOS` is still false in `src/config/google.js`)
- [x] Me: check the app still builds (Android and iPhone code both build; settings load with the watch plugin)
- [x] Apple Watch folders copied exactly as Rishi sent them (`targets/watch`, `modules/daizo-watch`)
- [x] Saved: commit 3f8b67b on development (7 Dec, not pushed yet)
- Not checked: how the 3 Home cards look on a phone (Step 12)

### Step 3. Small fix: last "$" in the app
- [x] Me: Notifications screen now shows "+₹1,250.00" instead of "+$12.00" (7 Dec)
- [x] Me: checked the whole app, server and admin panel: no other $ amounts
- [x] Me: 3 server texts said "₹2400.00"; now "₹2,400" like the rest of the app (expense added, expense reopened, "X paid Y"). Live after Step 4.
- [x] Checked: server tests 665/665 pass, Android app code builds
- [x] Saved: commit 1c4c8bd on development (7 Dec, not pushed yet)

### Step 4. Update the live server with what is already built (done 7 Dec)
This morning's server changes are not on the server yet.
- [x] Me: pushed the saved changes to GitHub (development, 1c4c8bd, 7 Dec). No new server settings needed.
- [x] You: on the server ran `cd /opt/splitx`, `git pull`, `docker compose up -d --build` (7 Dec)
- [x] Me: checked 7 Dec: health ok, Daizo logo address answers (was missing), login with an unknown email says "No account, sign up", admin panel has the Daizo icon. The ₹2,400 texts came with the same update (not seen directly: it would need a real expense).

### Step 5. Firebase settings for phone login (Part 1)
**7 Dec evening: phone login moves to MSG91 (your decision). 5a, 5b, 5f and Step 6 are no longer needed for phone login; see Step 7b.**
Done on the Firebase website, project splix-e3191. I guide you click by click.
- [ ] 5a. Rishi upgrades to the paid plan (Blaze) with the company card (your answer, 7 Dec). If he can't open the project, you add his company email as Owner. Set a spending alert.
  - 7 Dec: Rishi can't open splix-508709 ("no permission"). He asked for:
    - [x] Owner on splix-508709 (Google Cloud project named "splix"): already there, Rishi's email subscriptions@trebledsolutions.com is Owner (checked 7 Dec, Google said "principal already exists"). His "no permission" is most likely a different Google account signed in on his browser; asked him.
    - [x] Owner on splix-e3191 (Firebase): added 7 Dec, Rishi has access.
    - [x] Billing: checked 7 Dec, splix-e3191 has no billing account, so he doesn't need "Billing Account Administrator". As Owner he upgrades to Blaze himself and makes a new billing account with the company card (he becomes its admin). Message sent to him with a budget alert ask.
- [ ] 5b. Turn on Phone sign-in. Allow only India and the US.
- [x] 5c. Add an iPhone app, bundle ID com.daizo.app (done 7 Dec; file checked: bundle com.daizo.app, project splix-e3191, Google sign-in on; saved in Downloads\GoogleService-Info.plist)
- [x] 5d. (done 7 Dec, same key in both the production and development rows) Upload the Apple push key (.p8) under Cloud Messaging (we have AuthKey_5QJMAWT5T2.p8 in `C:\Users\anand\daizo-keys`; use it unless Rishi says his is different)
- [x] 5e. Android app com.splity.app: add the release key's SHA-1 and SHA-256 (we have them), turn on Play Integrity. Not on Play Store yet (your answer, 7 Dec), so the Play signing key comes later.
  - Done 7 Dec. New google-services.json checked (has the release SHA-1) and copied into `mobile/` (only the sign-in client lists changed; not committed yet). Play Integrity turned on.
- [ ] 5f. Add 2 test phone numbers with fixed codes
- [ ] 5g. Send Rishi the iPhone file (GoogleService-Info.plist) and the 2 test numbers (he wants these as soon as possible)

### Step 6. Firebase secret key on the server
- [ ] You (I guide): put Firebase's secret server key on the server, privately (never in the code or the zip)
  - Now done in the admin panel, no server terminal: Third-Party APIs → "Firebase (phone sign-in)" → paste the key file → Save → it tests itself. Do it after Step 7 is on the server.

### Step 7. Phone login on the server (Part 2)
Waits for: Step 1 answers (questions 4 to 10), Step 5, Step 6.
Built 7 Dec without waiting for Rishi's answers (we went with the answers in our message). 682 server tests pass. Committed and pushed 7 Dec (7cc341b), live on the server 7 Dec.
- [x] Me: new login `POST /auth/phone` (checks Firebase's proof, takes the number from it, finds or creates the account)
- [x] Me: limit of tries per hour, blocked accounts get "account suspended"
- [x] Me: phone numbers saved as +91... everywhere (old ones too: changed once when the server starts)
- [x] Me: accounts with no email work everywhere (profile, forgot password, admin panel, emails, invites)
- [x] Me: `POST /auth/phone/link`: a logged-in user confirms their number and it is added to their account (409 PHONE_IN_USE if another account has it)
- [x] Me: accept the new Google ID from GoogleService-Info.plist on the server too: `65833212507-hvi3joo3qg1r0kikd4f5ms69cmdnrtdu.apps.googleusercontent.com`
- [x] Me: written up for Rishi in API.md (`POST /auth/phone`, `POST /auth/phone/link`, examples, error codes)
- [x] Commit and push (your OK, 7 Dec)
- [x] You: put it on the server: `git pull` + `docker compose up -d --build` (7 Dec; checked live: answers 503 PHONE_LOGIN_NOT_CONFIGURED until Step 6)
- [ ] Then Step 6 (Firebase key in the admin panel)
- [ ] Tell Rishi to switch on his phone screens
- [ ] Test with Rishi (his 5 tests):
  - [ ] New number gets the SMS, account is made, Complete Profile shows
  - [ ] Same number again opens the same account
  - [ ] Android reads the code by itself (needs a real number, not a test number)
  - [ ] Wrong code gives an error and makes no account
  - [ ] Expired or fake proof gets "not allowed" (401)

### Step 7b. Phone login with MSG91 instead of Firebase (decided 7 Dec evening)
The app sends the number, our server has MSG91 text a code, the app sends the code back, our server checks it with MSG91. No SDK in the app. The Firebase way still works but is not used.
- [x] Me: `POST /auth/phone/send-code`, and `POST /auth/phone` / `/auth/phone/link` now take `{ phone, code }` (7 Dec)
- [x] Me: limits: a new code every 30 s at most, 5 codes an hour per number, 5 wrong tries per code
- [x] Me: test numbers with a fixed code and no SMS (for App Store review), set in the admin panel
- [x] Me: admin panel card "MSG91 (phone sign-in SMS)"; 10 new tests pass; API.md updated; Rishi's part added to `MESSAGE-TO-RISHI-3.md`
- [x] Commit and push (your OK, 7 Dec, a070e47)
- [x] You: put it on the server: `git pull` + `docker compose up -d --build` (live 7 Dec; answers 503 until the MSG91 keys are in)
- [x] Me: Rishi's spec (8 Dec): also `POST /auth/phone/send` and `POST /auth/phone/verify`, `resendAfter` in the answer, empty name for a new number, his error wording; old names still work; 733 tests pass
- [x] Commit and push (your OK, 8 Dec)
- [x] You: put it on the server again (9 Dec, with Step 15)
- [ ] You: in MSG91, make an OTP template with ##OTP## (DLT-approved for India, Daizo's sender ID)
- [ ] You: admin panel, "MSG91 (phone sign-in SMS)": Auth Key, template ID, a test number (e.g. +919999999999=123456)
- [ ] Me: check it live with your number (you get the SMS and read me nothing: you type the code into the test)
- [ ] Rishi: build the phone screens on the two calls
- [ ] Open: "Android reads the code by itself" needs the app's SMS hash in the template; later

### Step 8. Apple push key (for iPhone notifications and calls)
Waits for: Rishi sending the .p8 key, Key ID and Team ID.
- [ ] You: check if his key is the same as the one already in Expo (Key ID 5QJMAWT5T2). If not, upload his to Expo.
- [ ] You: admin panel, Third-Party APIs, "Apple push (iPhone calls)": fill it in, Environment = production, press Test

### Step 9. Tell Daizo (voice commands) on the server
**9 Dec: moved to OpenAI only (Rishi's ask, Step 15). The Sarvam and Claude cards and keys are gone; it uses the OpenAI key that is already in the admin panel.**
Waits for: Sarvam AI key, Anthropic (Claude) key, Step 1 answers (questions 1 to 3).
- [x] Me: admin panel cards "Sarvam AI (Tell Daizo speech)" and "Claude (Tell Daizo understanding)", with a Test button (7 Dec)
- [x] ~~You: put the Sarvam and Claude keys in those cards~~ not needed any more (OpenAI, 9 Dec)
- [x] Me: `POST /assistant/text` (7 Dec)
- [x] Me: `POST /assistant/voice` (Sarvam Saaras v4 turns speech into text; audio kept in memory only)
- [x] Me: `POST /assistant/commit` (saves the draft only when the user taps "Set it")
- [x] Me: 50 free commands a day (changeable on the Claude card), then a Tell Daizo price in Wallet settings, else 402 NEED_CREDITS
- [x] Me: log the cost of each command (no words or audio kept, 30 days); `docker compose exec api node scripts/assistant-costs.js` prints the first 100
- [x] Me: 714 server tests pass (Tell Daizo with a stand-in Claude and Sarvam; never run against the real ones yet); written up in API.md and `MESSAGE-TO-RISHI-3.md`
- [x] Commit and push (your OK, 7 Dec, ab92f3a, with Step 10)
- [x] You: put it on the server (7 Dec; checked live: /assistant answers 401 without login, RevenueCat webhook 503 NOT_CONFIGURED until the panel card is filled)
- [ ] Put it on the server, tell Rishi
- [ ] Tell Daizo checklist (from his spec), each one tested:
  - [ ] Each example sentence gives the right draft (send him the answers)
  - [ ] Real voice from an iPhone and an Android phone, Hinglish, noisy room
  - [ ] "Aman ko..." in a group with two Amans asks which one
  - [ ] Reminder for another member rings on THEIR phone, with "Set by...", and a chat card appears
  - [ ] Reminder for me with no group rings only for me
  - [ ] Grocery items show in the Groceries list on everyone's phone
  - [ ] An expense updates balances like a normal expense
  - [ ] Nothing is saved without "Set it"
  - [ ] The 51st command of the day says "need credits"
  - [ ] No audio files left on the server

### Step 10. Buying credits (Apple and Google payments through RevenueCat)
Waits for: RevenueCat account, credit packs and prices in the Apple and Google stores, Step 1 answers (questions 11 and 12).
- [x] Me: server adds credits to the wallet only when RevenueCat reports a purchase (never from the app): `POST /api/v1/webhooks/revenuecat`, refunds taken back, admin card "RevenueCat (buying credits)" (7 Dec; tested with made-up RevenueCat events only)
- [ ] Rishi: send the credit pack product IDs and credits; app calls `Purchases.logIn(user._id)`
- [ ] You: add the webhook in RevenueCat and the same header value + packs in the admin panel
- [ ] Put it on the server, tell Rishi
- [ ] Test a real test purchase on Android and iPhone

### Step 11. Just me: finish and test
The server part is already built and live.
- [x] Home cards: decided to bring them back (done in Step 2)
- [ ] Test on a real phone and tick his Just me checklist:
  - [ ] New account with no group: can add a personal expense, task and reminder; nothing asks to make a group first
  - [ ] Personal expense: add, edit, delete, receipt photo, change the date to yesterday
  - [ ] Repeat monthly: a copy appears on the day; stopping it stops future copies
  - [ ] My spending total = my expenses + my share of group bills (₹2,400 bill, 4 people, paid by someone else = ₹600 for me); paying people back not counted
  - [ ] Change the category of a group share just for me: only my spending changes
  - [ ] Month switcher, category list, Just me / Groups filter, trends
  - [ ] Budget: Food ₹1,000, ring at 80%: ₹850 rings once, over ₹1,000 rings once more, then nothing that month
  - [ ] Personal task with a reminder rings as an alarm with the phone locked (iPhone and Android); ticking it stops the reminder; deleting it deletes the reminder
  - [ ] Daily repeating task: tick it, tomorrow's appears with its reminder
  - [ ] My Day shows personal and group tasks together, filter works
  - [ ] Reminders filter; a daily and a monthly reminder ring on both phones
  - [ ] A second member of the same group can't see the first user's personal items anywhere
  - [ ] Budget and monthly summary notifications open the right screen
  - [ ] Old groups, tasks, reminders and expenses unchanged

### Step 12. Android app tested on a real phone
- [ ] Me: build the Android app (APK) with everything above
- [ ] You: install on your phone and test, including reminders ringing as alarms

### Step 13. Send everything back to Rishi
- [ ] 1. Full code (zip without junk folders like `%ProgramData%`, `node_modules`, `android`, and without secret key files)
- [ ] 2. List of everything we changed
- [ ] 3. New server addresses with real example answers
- [ ] 4. Cost of each voice command (first 100 tests)
- [ ] 5. The tested Android app
- [ ] 6. Both checklists ticked (Just me, Tell Daizo), unfinished items marked

### Step 14. Face scan with Amazon Rekognition (asked 8 Dec)
Today's face scan (our own OpenCV service) is not accurate enough. It keeps working until Rekognition is switched on.
- [x] You: OK to build (8 Dec)
- [x] Me: Rekognition behind the same face scan screen (no app change): each group gets its own face collection in AWS; photos are added when uploaded, a scan searches only that group; deleting a photo, an account or a group deletes its faces in AWS
- [x] Me: admin panel card "Amazon Rekognition (face scan)": access key, secret, region (Mumbai), match level (90%); while it is empty, the old service keeps working; its Test button says if the key is wrong or lacks permissions
- [x] Me: old photos are scanned again with Rekognition once it is switched on (costs about $1 per 1,000 photos)
- [x] Me: 732 server tests pass (8 new ones with a stand-in AWS; real AWS never called); admin panel builds
- [x] Commit (your OK, 8 Dec)
- [x] Push (your OK, 8 Dec)
- [~] You / Rishi: AWS account (made, 9 Dec), Mumbai region, an access key for a user that may only use Rekognition (I give the exact permissions); key goes in the admin panel only
- [ ] You / Rishi: AWS "AI services opt-out" so AWS does not keep our photos to improve its service; privacy policy line about face data
- [x] Code on the server (9 Dec, with Step 15); switched off until the key is in
- [ ] Test with real group photos (after the key)

### Step 15. Rishi's 9 Dec asks (built 9 Dec)
- [x] Me: Tell Daizo on OpenAI only: speech with `gpt-transcribe` (members' names as the hint, language detected), understanding with `gpt-6.1-terra` and Structured Outputs; same endpoints, fields, errors and limits. Rishi's `gpt-5-mini` is switched off by OpenAI on 11 Dec, `gpt-4o-mini-transcribe` on 26 Feb 2027, so we use their named replacements (changeable on the OpenAI card)
- [x] Me: Sarvam and Claude cards, settings and the Claude package removed; the free commands per day are now on the OpenAI card
- [x] Me: audio never written to disk or storage (in memory, sent to OpenAI, dropped); `store: false` on every OpenAI call
- [x] Me: cost per command logged in dollars; `assistant-costs.js` prints it in rupees, with the average; `try-tell-daizo.js` can send a recording (`--audio`) or run Rishi's 4 commands (`--rishi`)
- [x] Me: bill scan `POST /expenses/receipt/scan`: amount, title, date, category (null when unread, foreign bill = no amount), photo not stored, 30 a day per person (OpenAI card), cost logged
- [x] Me: `PATCH /expenses/:id` for group expenses with the create body; creator or payer only; balances, chat card and "you owe" follow; money locked once someone paid (409 EXPENSE_HAS_PAYMENTS, flagged to Rishi)
- [x] Me: `createdBy` is already in `GET /groups/:id/expenses` (nothing to build)
- [x] Me: 743 of 744 server tests pass (11 new; OpenAI is a stand-in, never called for real). The one failure is the My Day test, which fails after 10 PM India time because it puts a task "2 hours from now" (tomorrow); nothing to do with this work
- [x] Me: API.md and `MESSAGE-TO-RISHI-4.md` written
- [x] Commit and push (your OK, 9 Dec, 2dbcb12)
- [x] You: put it on the server (9 Dec)
- [ ] You: OpenAI card in the admin panel: press Test (it now also checks the Tell Daizo and speech model names)
- [x] You: one bill scan on the server for its cost (9 Dec: Rs 0.31, 5.4 s): `docker compose cp ./bill.jpg api:/tmp/bill.jpg`, then `docker compose exec api node scripts/try-bill-scan.js <email> /tmp/bill.jpg`; or with no file, it reads the newest receipt photo saved on that account
- [x] You: ran the `--rishi` try script live (9 Dec, group Goa Trip): all 4 understood correctly; cost Rs 0.10 to 0.19 each (about Rs 0.14 average, text only); time 3.3 to 8.9 s (spec wants about 3 s)
- [x] One bill scan live (9 Dec: Rs 0.31 a scan)
- [ ] One voice recording live (speech cost) and one real bill (right answers)
- [ ] Me: send Rishi the 4 real answers, the average cost per command and the cost per scan
- [ ] Rishi: confirm the "money locked after a payment" rule

### Step 16. Launch night: credits for Tell Daizo, bill scan, Face Scan (Rishabh, 9 Dec 11:42 PM)
No RevenueCat and no Daizo Plus for now: the app launches free, on the monthly free credits. RevenueCat + Plus come in the next update.
- [x] Me: launch numbers are the defaults (editable in admin panel, Wallet): 100 free credits a month, 50 welcome credits (never expire), AI itinerary 20, group call 5 per 10 minutes, Tell Daizo 2 per command, bill scan 3, Face Scan 5
- [x] Me: Tell Daizo, bill scan, Face Scan charged from the wallet (features `tell_daizo`, `bill_scan`, `face_scan`) before OpenAI or AWS is asked; too few credits = `402 NO_CREDITS { needed, balance, feature }` and nothing is sent; given back when it fails or does nothing (nothing heard or to set, nothing read from the bill, no face in the picture). Bill scan keeps its 30 a day
- [x] Me: Tell Daizo's 50 free a day is now 0 (every command paid); `NEED_CREDITS` is gone, it is `NO_CREDITS` like the rest
- [x] Me: `prices` in `GET /wallet` has `tellDaizo`, `billScan`, `faceScan`; admin panel Wallet page has Bill scan and Face Scan prices
- [x] Me: raising the monthly credits mid-month gives everyone the difference straight away (existing accounts get 100 tonight, not on 1 Jan)
- [x] Me: 749 of 749 server tests pass; admin panel builds; API.md updated
- [x] Commit + push (92a787a); the live server has it (10 Dec: its admin panel shows the Bill scan and Face Scan prices, which only that commit has)
- [ ] You, after the update: admin panel, Wallet: check the numbers above are there (an older save keeps its old numbers); OpenAI card: "Free Tell Daizo commands per day" empty or 0
- [ ] Send Rishabh the reply with the numbers (in chat 10 Dec)
- [x] Email code login (`/auth/email/send-code`, `/auth/email/code`): not built, not needed. You chose (10 Dec) the existing email sign-up instead: register, code by email, verify-email; email + password login; forgot password. MSG91 phone login is on hold (MSG91 problem), stays off while its card is empty
- [x] Me (10 Dec, Rishabh's bill scan test): `amount` was already a plain number; now, when the grand total is not in the photo, the server adds it up (subtotal or item lines, plus taxes and charges, minus discounts) and says so with `amountSource`: "total" or "added". 751 of 751 tests pass
- [x] Committed + pushed (c8545f7); on the server after `git pull; docker compose up -d --build`
- [ ] **You, before the launch: a real email sender.** Resend, Domains, add `daizo.app`, put its DNS records where daizo.app is registered, Verify; then admin panel, Resend card: sender `Daizo <no-reply@daizo.app>`, Send test email. Until then real people get no codes, and the sign-up code shows in the app (anyone can sign up with someone else's email)

### Step 17. Rishi's build 25 for Android (10 Dec)
Rishi sent the whole app as one zip (build 24, then build 25 = build 24 + the new My Tasks screen). Build it as it is: no screen, text or colour changes.
- [x] Me (done, then replaced by build 29 below): APK + AAB from build 25, package com.splity.app (his handover: keep it until the switch below is done), versionCode 4 (build 24/25 and our last build were 3), signed with our release key. Built in C:\daizo-b25\daizo, outside the repo
- [x] Me: group expenses save and return `receipt` (the bill photo link); `createdBy` was already returned. Uncommitted
- [x] Me: assetlinks.json lists both com.splity.app and com.daizo.app (ANDROID_PACKAGE takes several), so the package switch needs no server change later. Uncommitted. **Check the VPS backend/.env:** if it has `ANDROID_PACKAGE=com.splity.app`, change it to `com.splity.app,com.daizo.app` or delete the line
- [x] Me: Face Scan turns iPhone HEIC into JPEG first (new library heic-decode, your OK 10 Dec; runs in a worker thread), for both engines; HEIC gallery photos that failed before are scanned again once at start-up. Tried on a real iPhone photo here (4032 x 3024, 3 s). 756 of 756 tests pass. Uncommitted
- [ ] DECIDED 10 Dec: switch Android to com.daizo.app now (no new com.splity.app client). You: Google Cloud project #767903745715 Android client com.daizo.app + release SHA-1; Firebase Android app com.daizo.app + google-services.json to Downloads; server .env ANDROID_PACKAGE=com.daizo.app,com.splity.app + ANDROID_CERT_SHA256. Me: app.json package + google-services.json, versionCode 6, rebuild. Later: Play Console app + Play signing SHA-1 as one more com.daizo.app client. Was: package switch to com.daizo.app (Rishi's handover): Firebase Android app + google-services.json, Google sign-in client, Play Console app. Only if com.splity.app is NOT already public on Play with real users

### Step 18. Swipe between tabs (Rishi's ask, 10 Dec)
- [x] Me: the 5 bottom tabs follow the finger and the next one slides in, like WhatsApp (new SwipePager.js + createSwipeTabNavigator.js; the same tab bar). Inside a group the tabs follow the finger too (replaces the old swipe that switched on lift). Right swipe on a message stays Reply; left-edge Back kept
- [x] Me: bottom sheets already follow the finger from the top strip; the two choice pickers (SelectField, SearchSelectField) now move from anywhere while their list is at the top. Forms keep the top strip (a date wheel must not drag the sheet)
- [x] Me: versionCode 7, APK + AAB built from C:\splitx\mobile, committed and pushed (3afe327, b1aec84)
- [x] You: tried v7 on the phone (10 Dec video): tapping a tab slid the page, but finger swipes did nothing (the list under the finger scrolled up/down instead)
- [x] Me: fix: added react-native-gesture-handler (native), so Android decides sideways vs up/down the moment the finger moves. App.js root wrapped; old builds fall back to the JS swipe. versionCode 8, new APK + AAB (Downloads\daizo-android-v8.apk/.aab). Committed and pushed
- [x] Me: tested on the emulator, recorded (C:\splitx\swipe-test-*.mp4, not in git): v7 failed 3 of 3 swipes on Home (even a straight one); v8 passed all: Home → Groups → Tasks → Expenses, inside a group Chat ↔ Expenses ↔ Tasks, up/down scroll stays on the tab, swipe right on a message = Reply
- [ ] You: install v8 over v7 on your phone and try the swipes (swipe over the middle of the screen, not on a sideways row like Upcoming Trips)
- [ ] Rishi: rebuild iOS (new native library) and check the same on iPhone (in MESSAGE-TO-RISHI-5.md, part 5)

### Step 19. Rishi's build 37 + server brief (12 Dec brief, done 11 Dec)
App (Rishi's 1.1.1 / iOS 37 zip, "Daizo app source 1.1.1 build 37"):
- [x] Me: his 21 changed files copied into mobile/ (call menu + Tell Daizo mic in the chat header, WhatsApp message bar, emoji + GIF picker, keyboard fix, My Groups one amount, attraction → itinerary day, camera back on in calls, Make/Dismiss Group Admin, one-to-one chat links removed, version 1.1.1). His base was our versionCode 9 code: nothing of ours lost, swipe fix (gesture handler) still in. No new libraries. `expo.gif.enabled=true` is already in the generated gradle.properties
- [x] Me: Android build versionCode 10 / 1.1.1, release key (SHA-256 EE:44:DA…), APK + AAB in Downloads as daizo-android-v10.apk/.aab. Not tried on a phone
- [ ] You: send Rishi the AAB (the .aab file only, never the key or passwords)
- [ ] You: try v10 on a real Android phone, as Rishi asks: message bar on the keyboard, emoji + GIF picker, GIFs moving in chat, call button menu, mic opens Tell Daizo

Server (brief items in Rishi's order):
- [x] 1. More than one admin: `admins` on every group (start-up step fills old groups with their admin, else creator; `admin` stays the first admin for old builds), `PATCH /groups/:id/members/:memberId/role` {role: admin|member} → {data:{group}}, 403 ADMIN_ONLY, 400 LAST_ADMIN, chat lines "X made Y an admin" / "X dismissed Y as admin". Every admin check uses the list (lists, destination, remove member, delete group, delete day, delete reminder, take back a claim, AI replan). Leaving: no successor while another admin stays; the last admin keeps today's rule. Account deletion keeps the list right. 17 tests
- [x] 4. Reminder date bug: cause found and fixed. The server moved any time less than 30 s ahead to the next day; "in 1 minute" at 3:48:35 came back from the model as 03:49 (25 s ahead) → Saturday. Now: "in N minutes" is a number (inMinutes) added to the moment it was said; a time moves a day only when it is really past; a time in the minute just gone rings now; a late "Set it" rings now instead of failing. Watch reminders already send the same reminder-sync push as app ones (now tested). Backup push: time-sensitive on iPhone, checked every 5 s instead of 30 s. 11 tests
- [x] Read-only check for the 11 Dec Watch reminder: `scripts/check-watch-reminders.js` (run on the VPS after the redeploy)
- [x] All 784 server tests pass (11 Dec)
- [x] Me: committed and pushed (app a9dbde1, server 8ed8094), 11 Dec
- [ ] You: redeploy the server (git pull, docker compose up -d --build api); run the Watch check; tell Rishi 1 and 4 are live
- [x] You: redeployed 11 Dec (admins filled in for 57 groups, sweep on) and ran the Watch check
- [x] Check result (night of 11 Dec, 2:28 to 4:58 AM): 7 Tell Daizo commands (6.5 to 8.5 s each), 3 reminders saved, all a day late (made 3:17, 3:36, 3:40 AM, saved for Sat 3:50 AM and Sat 9:00 AM twice). All 3 alarms were set on the phone (the silent push worked). The 3:48 "in 1 minute" one is not there (never saved, or deleted)
- [ ] Rishi: delete those 3 reminders, or they ring Sat 12 Dec 3:50 AM and 9:00 AM
- [x] Found: the 30 s fix covers only "in N minutes". The other 3 are the AI choosing tomorrow's date at night
- [x] Me (11 Dec): fixed. The AI now returns only the day as said (today / tomorrow / day after / a weekday / a date) and the clock time; the server works out the date in the person's time zone. Before 5 AM "tomorrow" (kal) means the coming morning (the same date), "parso" one day after that. A weekday named is the coming one (next week once its time has gone). The four reminders of that night now all land on Friday (tested). All 789 server tests pass. Not committed or deployed yet
- [x] You: pushed (e8eefb9) and redeployed, 11 Dec
- [ ] Rishi: confirm the night rule is what he wants (note 7)
- [ ] Rishi: Time Sensitive Notifications capability on iOS, or the time-sensitive flag is ignored
- [x] 2. Tell Daizo faster (11 Dec, me): the model's thinking is off by default (admin panel, OpenAI card, new "Tell Daizo thinking": none / low / medium; was low). The answer no longer waits for the log to be saved; open tasks are read while the credit is taken and the speech step runs. Each command now logs how long speech to text and understanding took (scripts/assistant-costs.js [count] --latest). 790 server tests pass. Not measured on real OpenAI yet
- [x] 2. Checked OpenAI's docs (11 Dec): no faster model for a finished recording than gpt-transcribe (the others shut down 26 Feb 2027). Transcript + group context were already one call. The real route under 2 s is gpt-live-transcribe while the person speaks (app streams the mic, about 4x the speech price): told Rishi
- [ ] You: OK to push, redeploy, say a few commands, then run the cost script with --latest to see the times
- [x] 3. Place search on Google Places (11 Dec, me), as Rishi's follow-up asked: Autocomplete with session tokens (server keeps one per person + group when the app sends none), Place Details for a picked place (new GET /groups/:id/places/details/:placeId, name/address/location/ID only), coordinates kept 29 days (Google allows 30; names/addresses can't be kept), search answers never cached, Geoapify fallback on failure / refused key / 3,000 Google calls a day, "Google Maps" credit, key in the admin panel (Third-Party APIs → Google Places) or GOOGLE_PLACES_API_KEY. Suggestion cards stay on Geoapify. 17 tests. Never run on real Google. Note: daizo-notes/MESSAGE-TO-RISHI-10.md
- [x] 4. Rishi's build 38 zip (11 Dec, itinerary voice + admin controls + privacy) put into mobile/ as sent, and the server side built (11 Dec, me):
  - Admin controls: chatLocked / callsDisabled on groups, PATCH /groups/:id/settings (admins only), the four chat lines, push for chat on/off, group:settings, 403 CHAT_LOCKED for non-admin messages and uploads, 403 CALLS_DISABLED for call-start and started (no ring, no charge)
  - Privacy: no other member's email or phone in any answer (name, avatar, lastSeenAt only); admin panel unchanged
  - Itinerary with Tell Daizo: focus / followUpId, drafts with replace/add/remove/move/update, Google Text Search for real places, later activities moved on overlap, venue + event suggestions (event web search cached 6 h), commit admins only (ITINERARY_ADMIN_ONLY) charged like one AI replan, undo 24 h (POST /groups/:id/itinerary/undo/:draftId). Snapshot + restore instead of a Mongo transaction
  - App asks from the user: emoji panel closes on a tap on the messages and on Back; profile photos (PUT/DELETE /users/me/avatar, 640 px square, no camera data; picker on Profile, Edit Profile and a new optional step after sign-up; every person's avatar shows it); tap a person's photo or name → profile with a Message button and full-screen photo
  - 856 server tests pass, Android bundle builds. Never run on real OpenAI/Google, not on a phone. Not committed or deployed yet. Rishi's test lists wait for the redeploy. Note: daizo-notes/MESSAGE-TO-RISHI-11.md
- [x] 5. Rishi's build 40 zip (11 Dec) put into mobile/ (10 files; versionCode kept at 12): Message button gone from the member profile (Daizo is group chat only: never add a one-to-one chat way in), "Remind <Name>" on assigned tasks, "Pick" people on group reminders, confirms inside forms, save errors shown in the reminder sheet. Server side of his "Remind one person" brief (11 Dec, me):
  - Assignee reminders: `reminder:changed` now also goes straight to each assignee (once per device); the silent push and the due-time backup push already went to them. A reminder aimed at someone by name now rings even in a group they muted (their own switch on it still silences it)
  - "Pick": scope 'people' + people[] on create and PATCH (members only: 400 NOT_GROUP_MEMBER / NO_PEOPLE_PICKED), stored as scope 'group' + audience 'people', shown as scope 'people' with people [{_id, name, avatar}]; rings for the creator + the picked; chat card for all, "Reminder Set" only to the picked; early ring and leaving the group keep the list in step
  - GET /app/release answers features: { reminderPeople: true }
  - 8 new tests. Note: daizo-notes/MESSAGE-TO-RISHI-12.md
- [ ] You: OK to push, redeploy, then put the key in the admin panel and press Test
- [ ] Rishi: app calls the details endpoint when a Google result is tapped (and sends its own session token)
- [ ] 5. Stream: 720p cap (call type setting) + Rishi on the Stream dashboard (you, on Stream's site)
- [ ] 7. Admin panel, when 1.1.1 is on the App Store: iOS latestBuild 37 + App Store link (you)
- [x] 8. Chat with the AI planner (11 Dec, me): `POST /groups/:id/itinerary/ai/chat` {message, history, tz} → {reply, changes, proposalId}, nothing saved; `POST .../ai/chat/apply` {proposalId, changes} writes the picked changes from the server's own copy and charges the AI plan price once. Answers in one go (no jobId). Messages free but capped (30 a person a day, admin panel; 100 a group; 3,000 server); no credits for an Apply = no chat. API.md has both. 13 tests, all 803 server tests pass. Never run on real OpenAI. Not committed or deployed
- [ ] You: OK to push and redeploy, then tell Rishi it's on the server (note 8)
- [ ] Rishi: build the chat screen (note 8 has what the app sends and gets)
- [ ] At the Play release: Play's app-signing SHA-256 into ANDROID_CERT_SHA256 and its SHA-1 into Firebase/Google sign-in (Rishi's RELEASE-SIGNING.md)

### Step 20. Chat like WhatsApp: links, ticks, "seen by", reactions (11 Dec)
Rishi's ask (links) + yours (seen by, ticks, emoji reactions). Built on the build 37 app code; Rishi makes no app changes until he gets it back.
- [x] Server: ticks on every message (one grey = not on everyone's phone, two grey = on every phone, two blue = everyone saw it). Delivered when the app connects, loads the chat, or Android shows the notification; seen when the chat is on screen or "Mark as read" is pressed. Members who leave stop counting. Live updates to the sender only
- [x] Server: Message info (sender only): read by + time, delivered to + time, not delivered yet
- [x] Server: emoji reactions, one per person; the sender gets a push
- [x] Server: link preview cards (title, picture, site; YouTube thumbnail), kept 7 days, pictures copied to our storage, public web addresses only (no private/local addresses, 6 s limit, size limits), saved on the message a moment after sending; GIFs never get one. `GET /links/preview?url=` for older messages. Instagram: Meta's oEmbed gives no thumbnails since Nov 2025, so the post page is read instead (may be blocked by Instagram's sign-in page)
- [x] App: links, emails and phone numbers tappable and underlined; hold one → Copy link; preview card under the message; ticks; reaction row + "+" on long press, emoji pill under the message (tap = who reacted, tap yours to remove); Info on my messages
- [x] Android: the phone reports "delivered" when it shows a chat notification (needs the new APK)
- [x] 15 new server tests, all 818 pass; Android + iOS bundles build. Not tried on a phone. Not committed or deployed
- [x] Pushed 11 Dec (server 912d139, app cba226a)
- [x] Me: Android build versionCode 11 / 1.1.1 with this work, release key (SHA-256 EE:44:DA…), APK + AAB in Downloads as daizo-android-v11.apk/.aab. Not tried on a phone
- [x] You: redeployed 11 Dec (checked: /links answers on the live server)
- [ ] You: try v11 on a phone
- [ ] You: send Rishi the app zip + note 9 (daizo-notes)
- [ ] Rishi (optional): iPhone Notification Service Extension to report "delivered" while the app is closed (now only when the app opens)

---

## Questions for Rishi (Step 1)

"Decided" = we chose the best way and told Rishi in the message (he can still say no).

| # | Topic | Question | Answer |
|---|-------|----------|--------|
| 1 | Voice | Tasks already use "source" for something else | Decided: voice items use `via: "phone" / "watch"` |
| 2 | Voice | His app shows "almost ready" on any "not found" | Decided: expired draft = 410 DRAFT_EXPIRED, not your group = 403 |
| 3 | Voice | What counts toward 50 free a day | Decided: every /voice and /text call counts, "Set it" is free |
| 4 | Phone login | Google sign-in in Firebase makes a new iPhone Google ID | Decided: do it as he said; the app passes its own ID, so nothing breaks; server also accepts the new one |
| 5 | Phone login | Old unchecked profile numbers | Decided: never matched; add `POST /auth/phone/link` so existing users confirm their number (needs a button on his side) |
| 6 | Phone login | Old 10-digit numbers | Decided: starting 6 to 9 become +91, others kept as they are |
| 7 | Phone login | What "receipts" need an email | Asked Rishi |
| 8 | Phone login | 10 tries per internet address blocks shared addresses | Decided: 10 per phone number + 60 per address, per hour |
| 9 | Phone login | Deleted account's number logs in again | Decided: new empty account (his rule); suspended stay blocked |
| 10 | Phone login | Firebase push part would clash on Android | Told Rishi: add only the login packages |
| 11 | Payments | Who builds the app side | Asked Rishi (your answer, 7 Dec) |
| 12 | Payments | Is the app on the Play Store yet | No, not yet (your answer, 7 Dec) |
| 13 | Home | My Day card removed, Today / Next reminder left out | Bring them back (your answer, 7 Dec), Step 2 |

## Things we need from Rishi

| # | What | For which step | Received? |
|---|------|----------------|-----------|
| 1 | ~~Sarvam AI key~~ | Step 9 (voice) | Not needed: OpenAI only (9 Dec) |
| 2 | ~~Anthropic (Claude) key~~ | Step 9 (voice) | Not needed: OpenAI only (9 Dec) |
| 3 | Apple .p8 key, Key ID, Team ID | Steps 5d and 8 | We have one (5QJMAWT5T2, team QRLU236DNK); asked Rishi if it is the same |
| 4 | Firebase paid plan (Blaze) upgrade with the company card | Step 5a | No, Rishi does it |
| 5 | RevenueCat access + credit packs and prices in both stores | Step 10 | No |
| 6 | His newest app code (with the phone login screens) | Steps 7 and 12 | No |
| 7 | What "receipts" means; who builds the payment screens | Steps 7 and 10 | No |

## Already done (tell Rishi in Step 1)

- [x] Just me: built and live on the server
- [x] Sign in with Apple: built on 3 Dec, live (never tried with a real Apple account)
- [x] Google login on iPhone: fixed on 4 Dec. ID: `767903745715-drmqg33t25j26vt5prfjtrkjeiqi75k9.apps.googleusercontent.com`
- [x] 4 Dec task checks: all done (reminder link saved, reminder off when done, deleted with the task, names on claimed/completed, timer filled in, task:changed, 409 CLAIM_TAKEN)
- [x] ₹ in server notification texts (one $ left in the app, Step 3)
- [~] Apple key in Expo: one uploaded on 4 Dec (Key ID 5QJMAWT5T2). Check if it is the same as Rishi's.

## Cancelled / changed by Rishi

- Phone login with MSG91: on hold (a problem with MSG91, 10 Dec); sign-in by email (existing sign-up with code), Google and Apple. Server code stays, switched off.
- RevenueCat and Daizo Plus: not for launch; next update, after Rishi's App Store payment setup (Rishabh, 9 Dec night).
- MSG91, Twilio, DLT registration and the Android "app hash": not needed any more. Firebase does the SMS (Rishi, 7 Dec).
- Phone-only accounts need no email (Rishi, 7 Dec).

## Rules

- Don't change the Apple Watch folders.
- Don't remove or hide any screen or button without asking Rishi.
- Tell Rishi before building if something won't work as written.
- Keep: name Daizo, iPhone com.daizo.app, Android com.splity.app, the plugins folder, the alarm module and tone.

- [x] Me (12 Dec, evening): server for Rishi's build 49 briefs. Reminder fixes: a "Pick" reminder rings only for the people picked (its creator only if they picked themselves); an edit or delete sends `remove` to every phone that no longer should ring and clears their "alarm set" mark; a task's reminder follows reassignment (old assignee gets `remove` and `reminder:changed`). Admin notification: made or dismissed as admin, that person gets a push + in-app entry ("Rajeev made you an admin", data `{ type: 'group', groupId }`). Currency: `currency` on the user (INR/USD/EUR/GBP via PATCH /auth/me, null until set), pushes and notifications in each reader's currency, Tell Daizo and bill scan by `X-Currency`. Also: live test script for the planner (backend/scripts/try-smart-planner.js) and Tell Daizo itinerary costs now recorded. Needs: backend redeploy. Not on a phone.
- [x] Me (12 Dec): Rishi's build 43 put into mobile/ as sent (versionCode raised to 14 so it installs over v13). Server for his 12 Dec briefs: smart itinerary planner (whole days through Tell Daizo: add, remove, plan again, plan the trip; web research over 5+ sites kept 7 days, Google checks, real drive times from Google Routes, sunset, opening hours, rules checked in code with one fix round; 202 jobs + GET /assistant/jobs/:jobId; apply in one go with full undo of days, day count and dates), Plan with AI on the same planner with 1000-character notes, POST /assistant/transcribe (English text only, no credits), profile photos kept up to 1080 px and never enlarged. Flags: reminderPeople on, transcribe on, itineraryPlanner off until tested live (admin panel, OpenAI card, "Smart itinerary planner in the app" = on). Needs: "Routes API" enabled on the Google key, backend redeploy. Never run against real OpenAI or Google.
- [x] You + me (10 Dec): Expo push key (FCM V1, splix-e3191) assigned to com.daizo.app via eas credentials (no keystore uploaded to Expo)
- [x] Me (10 Dec, night): Rishi's Home numbers request on top of build 33: saved totals on the phone (utils/savedTotals.js, hooks/useSavedTotals.js; per account, cleared on sign-out) + one shared count-up number (components/CountUpAmount.js, 0.7 s ease-out, Reduce Motion respected) on Home Net Balance/You Owe/Owed To You, Expenses My spending total + You owe/You get, group Total Spent/You Owe/Owed You. Judgement call: a changed value counts from the old number, not from 0. Committed and pushed 597b191. APK + AAB versionCode 9 (com.daizo.app, release key C2:0B) in Downloads as daizo-android-build33-v9; iOS zip on the Desktop (daizo-ios.zip = build 33 + this change). Not tried on a phone. Note for Rishi: MESSAGE-TO-RISHI-6.md (daizo-notes folder)
- [x] Me (10 Dec, evening): Rishi's build 33 put into mobile/ exactly as sent. His base was our d14f0cf (nothing of ours lost); his changes: new AppSwitch on every switch, swipe in the wide-screen left pane, My Groups filter icon removed, bigger logo in icon.png + Watch icon, iOS buildNumber 33, new handover note. No new libraries, no server change. Android + iOS bundles pass. Android checks he asked for (swipes, group tour Chat step) still to do on the next APK (versionCode 9). Committed and pushed 4d16fe7. Note for Rishi: MESSAGE-TO-RISHI-6.md, kept outside the repo in the daizo-notes folder (also tells him about the 10 Dec load test and server fixes 3e46af4)
- [x] Me (10 Dec): repo mobile/ is now build 29 (48629cb) + com.daizo.app v6 (6739d38) + the approved 7 Dec Android work back (a657dfa: chat Reply/Mark as read, no-account sign-up offer, swipe viewer, small fixes). APK/AAB built from C:splitxmobile. Note for Rishi: MESSAGE-TO-RISHI-5.md
- [x] Me (earlier the same day): Rishi's build 29 (10 Dec, replaces 25): 12 app files changed (My Tasks All/Just me/Groups filter, swipe between group tabs, simpler task form, pull-down sheets + dark-backdrop fix), no new libraries, no server change. Built as com.splity.app, versionCode 5, release key; APK + AAB in Downloads (daizo-android-build29-v5). Only app.json versionCode changed
