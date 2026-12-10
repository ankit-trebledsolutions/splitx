Hi Rishi, the Android app from your build 29 is ready, with the new name com.daizo.app.

**1. The Android build**
- Built from your build 29 zip, signed with our release key (never the debug key).
- Package: **com.daizo.app** (done before any Play release, as your handover asked). com.splity.app was never on Play.
- **versionCode 6** (builds 25 and 29 went to testers as 4 and 5). versionName 1.1.0.
- Nothing failed to build.

**2. Files changed in your code**
- `app.json`: `android.package` com.splity.app → com.daizo.app, `android.versionCode` 3 → 6
- `google-services.json`: replaced with the new one from Firebase (it has both com.daizo.app and com.splity.app)
- Our 7 Dec Android work that was not in build 29 is added back (approved here for launch):
  - stacked chat notifications on Android with Reply and Mark as read: new files in `modules/splix-alarm/android` (ChatNotifications.kt, ChatThread.kt, ChatActionReceiver.kt, splix_ic_chat.xml, ChatTest.kt), small additions in SplixAlarmModule.kt, SplixMessagingService.kt, AndroidManifest.xml, `modules/splix-alarm/index.js`, `src/utils/chatNotifications.js`, `src/utils/pushNotifications.js`, `src/hooks/usePushNotifications.js`, `src/api/notifications.api.js`, `src/screens/group/ChatTab.js`
  - Log in: "No account found" offers sign-up, for email and for Google (`LoginScreen.js`, `RegisterScreen.js` takes the email, `AuthContext.js` and `auth.api.js` send `intent: 'login'` to /auth/google)
  - photo viewer: swipe between photos (`ImageViewer.js`, `GalleryTab.js`)
  - small fixes: `PlaceSearch.js`; `CreateGroupScreen.js` (a preset group type skips "What is this group for?"); `ExpenseDetailScreen.js` ("Paid <date>, <time>" under a member who paid their share)
  - kept exactly as you sent them: your Apple / phone / email-code login, your four Home quick actions, short names in splits
- **Please take your next zip from this code** (or add the same changes), so the next build does not lose com.daizo.app, the new google-services.json or the items above. I can send you the full `mobile` folder as a zip.

**3. Set up for com.daizo.app (10 Dec)**
- Google sign-in: Android OAuth client for com.daizo.app with the release SHA-1, in Google Cloud project 767903745715 (the project of the web/iOS client IDs the app uses)
- Firebase: Android app com.daizo.app in project splix-e3191 (push)
- Expo push: FCM key for com.daizo.app (being added today; until then notifications, alarms and calls do not reach the new app)
- Server: `/.well-known/assetlinks.json` lists com.daizo.app and com.splity.app with the release SHA-256, so invite links open the app (with our server update today)
- Still to do at the Play release: the Play app signing key's SHA-1 as one more Android OAuth client for com.daizo.app

**4. Server (live after our update)**
- Group expenses keep the bill photo: `receipt` on POST / PATCH /expenses, returned in the list and GET one; `createdBy` returned
- Bill scan: when the grand total is not visible, the server adds up the items and taxes (`amountSource: "added"`)
- Face Scan: iPhone HEIC photos are turned into JPEG on the server first; old HEIC gallery photos that failed are scanned again once
- Login stays as it is today (email + password, with the code by email at sign-up, plus Google and Apple). The email-code login and phone login (MSG91) stay unused, as hidden in your build; no new server routes for them

**5. Small thing I noticed (not changed)**
- Photos and files saved from the app to the phone are named `splix-<id>.jpg` (`src/utils/saveToGallery.js`, `saveToPhone.js`). You may want `daizo-` there.
