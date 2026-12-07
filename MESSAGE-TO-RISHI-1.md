Hi Rishi, thanks for the new code and the Firebase change. Before we build, here is what is already done, what we plan to do where your specs left a choice, and a few questions.

**1. Our changes from 7 Dec morning are not in your copy**
Your zip is built on our 5 Dec code. On 7 Dec morning we added: WhatsApp-style grouped chat notifications on Android (Reply / Mark as read / Mute from the notification), "No account? Sign up" on login, swipeable photo viewer, the 4 Home quick actions (Create Group, Add Expense, Plan a Trip, Invite Friend) and the paid time on settled shares. We will put these on top of your copy; nothing of yours changes. Watch folders untouched.

**2. Already done**
- Just me: server side is live on srv2035255.hstgr.cloud. Checklist ticked after phone tests.
- Sign in with Apple: `POST /auth/apple` is live (built 3 Dec). Send `{ identityToken, name, intent: "login" | "signup" }`.
- Google iOS client: it is for com.daizo.app since 4 Dec: `767903745715-drmqg33t25j26vt5prfjtrkjeiqi75k9.apps.googleusercontent.com` (same as in app.json). But `GOOGLE_SIGNIN_READY_IOS` in `src/config/google.js` is still `false`, so iPhone shows "coming soon". We will switch it on in the code we send back.
- ₹: all server push texts already use ₹. One "$" was left in the app's Notifications list; we are fixing it.
- 4 Dec server checks: all done (alert + reminderId saved, reminder off when the task is done and deleted with the task, claimedBy / completedBy with names, activeTimer filled by the server, `task:changed`, 409 `CLAIM_TAKEN`). Example JSON comes with the next drop.
- Apple push key: we already have a .p8 from your side (Key ID 5QJMAWT5T2, Team QRLU236DNK), in Expo since 4 Dec. If that is the key you meant, nothing to send: we will also put it in the admin panel (production) and in Firebase. If it is a different key, please send it privately.

**3. Home cards, sorry**
On 5 Dec we removed the old "My Day" card from Home and left out the Today and Next reminder cards. That was against your rule. We are bringing all three back.

**4. Our plan where the specs left a choice (tell us if you disagree)**

Tell Daizo:
- Tasks already have a field called `source` (the chat message a task came from). So voice items get `via: "phone" | "watch"` on the task, reminder and expense instead.
- Your app and watch treat any 404 as "almost ready". So: expired draft (after 10 min) = `410 DRAFT_EXPIRED`, a group you are not in = `403`. Please show "Say it again" for 410.
- Free limit: every `/voice` and `/text` call counts (each one costs us), `/commit` is free. The 51st call of the day = `402 NEED_CREDITS`.
- The Sarvam and Anthropic keys will be entered in the admin panel (Third-Party APIs), like our other keys, not sent in chat.

Phone login (Firebase):
- We will turn on Google sign-in in Firebase as you said. Your app passes the current iOS Google ID itself, so Google login doesn't change. We will also accept the new ID from GoogleService-Info.plist on the server, just in case.
- Only numbers confirmed by SMS log in. Numbers typed in Edit Profile before were never checked, so they are never matched.
- So existing users can add their number: `POST /auth/phone/link` (logged in, body `{ idToken }`) saves the confirmed number on their account. A number already on another account gets `409 PHONE_IN_USE`. This needs a "Confirm my number" button on your side (Edit Profile). Suggested text on your phone login screen: "Already have an account? Log in with email or Google first, then add your number in Profile."
- Old numbers: 10 digits starting 6 to 9 become +91; numbers with a country code are kept as +...; anything else stays as typed, unverified.
- Limits: 10 tries per phone number per hour and 60 per internet address per hour. Many phones in India share one address (Jio etc.), so 10 per address would block real users. SMS abuse itself is stopped by Firebase (India and US only, Play Integrity).
- A deleted account's number that logs in again gets a new, empty account (your rule). Suspended accounts stay blocked (`ACCOUNT_SUSPENDED`).
- App side: please add only Firebase's login packages (`@react-native-firebase/app` and `/auth`), not `/messaging`. Android push uses our own messaging service and the two would clash.

**5. Questions**
1. You wrote that accounts with no email must work for "receipts". Which receipts do you mean?
2. Credits: who builds the app side (RevenueCat SDK and the buy screen), you or us?
3. Credits: we need RevenueCat access, plus the credit packs (product IDs and prices) set up in App Store Connect and Play Console. The Android app is not on Play Console yet; test purchases on Android need at least an internal testing upload.
4. Firebase: please upgrade project splix-e3191 to the Blaze plan with the company card. If you can't open the project, tell us and we will add your company email as Owner.

**6. What we need from you**
- Sarvam AI API key (enter it in the admin panel, or share privately)
- Anthropic API key (same)
- RevenueCat access and the store products
- Your newest app code with the phone login screens, so the APK we test includes them

**7. Play Store**
The Android app is not on Play Console yet, so Firebase gets only our release key's fingerprints for now. We will add the Play signing key's when the app is uploaded.

**Order we will work in**
1. Merge your copy + our 7 Dec changes, ₹ fix, Home cards back, update the server.
2. Firebase setup after your Blaze upgrade, then we send you GoogleService-Info.plist and the 2 test numbers.
3. `POST /auth/phone` (and `/auth/phone/link`).
4. `POST /assistant/text` as soon as the keys arrive, then `/voice` and `/commit`, then the cost log.
5. Credits once RevenueCat and the store products are ready.
6. Android APK tested on a real phone, both checklists ticked, everything sent back.

Thanks!
Rajeev
