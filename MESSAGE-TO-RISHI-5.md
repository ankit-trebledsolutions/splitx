Hi Rishi, the Android app from your build 29 is ready, with the new name com.daizo.app.

**1. The Android build**
- Built from your build 29 zip, signed with our release key (never the debug key).
- Package: **com.daizo.app** (done before any Play release, as your handover asked). com.splity.app was never on Play.
- **versionCode 8** (builds 25 and 29 went to testers as 4 and 5, the first com.daizo.app build as 6, the first swipe build as 7). versionName 1.1.0.
- Nothing failed to build.

**2. Files changed in your code**
- `app.json`: `android.package` com.splity.app → com.daizo.app, `android.versionCode` 3 → 8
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
- Expo push: the FCM V1 key (splix-e3191 service account, the one com.splity.app uses) is assigned to com.daizo.app in Expo (no keystore given to Expo: we build and sign locally)
- Server: `/.well-known/assetlinks.json` lists com.daizo.app and com.splity.app with the release SHA-256, so invite links open the app (live, checked 10 Dec)
- Still to do at the Play release: the Play app signing key's SHA-1 as one more Android OAuth client for com.daizo.app

**4. Server (live, updated 10 Dec)**
- Group expenses keep the bill photo: `receipt` on POST / PATCH /expenses, returned in the list and GET one; `createdBy` returned
- Bill scan: when the grand total is not visible, the server adds up the items and taxes (`amountSource: "added"`)
- Face Scan: iPhone HEIC photos are turned into JPEG on the server first; old HEIC gallery photos that failed are scanned again once
- Login stays as it is today (email + password, with the code by email at sign-up, plus Google and Apple). The email-code login and phone login (MSG91) stay unused, as hidden in your build; no new server routes for them

**5. Swiping between tabs, as you asked (one new native library: please rebuild iOS)**
- **New library: `react-native-gesture-handler` ~2.28.0** (added with `npx expo install`, the version Expo SDK 54 expects). Please run `npx expo prebuild` / `pod install` and rebuild iOS. Why: the first version (JavaScript only) failed on a real Android phone. Most finger swipes did nothing, because the list under the finger started scrolling as soon as the finger drifted a little up or down, before JavaScript could claim the swipe. The library decides on the UI thread instead: sideways first = change tab, up/down first = scroll.
  - `App.js`: everything is wrapped in `GestureHandlerRootView` (the library needs it at the root)
  - new `src/utils/gestureHandler.js`: loads the library only if its native part is in the build; an older build falls back to the JavaScript swipe instead of crashing
  - `SwipePager.js` uses a `Gesture.Pan()` (starts after 10 pt sideways, gives up after 20 pt up/down, only toward a tab that exists)
- The 5 bottom tabs (Home, Groups, Tasks, Expenses, Profile): the page follows the finger and the next tab slides in, as in WhatsApp. The tab bar is the same one as before (React Navigation's own `BottomTabBar`); only the pages changed.
  - new `src/components/SwipePager.js` (the pages side by side, moved with Animated)
  - new `src/navigation/createSwipeTabNavigator.js` (stands in for createBottomTabNavigator: same screens, options, tab taps, `navigate('Groups')`, focus and Back)
  - `src/navigation/MainTabs.js`: uses it (3 lines)
  - `src/screens/MyGroupsScreen.js`: fetches the groups once quietly when the page is first drawn (it sits beside Home now), so the first swipe does not show "No groups yet"
- Inside a group: the tabs (Chat, Expenses, Tasks, …) follow the finger the same way, in the order of the strip (`GroupChatScreen.js`; this replaces the old swipe that switched only when the finger lifted). Each tab's content is drawn by `renderOthers(key)`; on a phone the page beside the one showing is drawn too, so it is there to pull in. The wide (iPad) layout is unchanged.
  - kept: a right swipe on a message is still Reply (chat is the first page, so the pager never takes a right swipe there); a swipe from the left edge (30 px) stays iOS Back; rows that scroll sideways (Home cards, gallery chips) keep their own swipe
- Bottom sheets: they already follow the finger when pulled down by the top strip (grabber + title). The two pickers that are only a list of choices (`SelectField.js`, `SearchSelectField.js`) now move from anywhere while the list is at its top, like "Who is this for?". Forms with wheels and fields keep the top strip only, so a date wheel or a field is never dragged by mistake.
- Please check it on iPhone: swipes between the bottom tabs, inside a group, Back from the left edge, and Reply on a message.

**6. Small thing I noticed (not changed)**
- Photos and files saved from the app to the phone are named `splix-<id>.jpg` (`src/utils/saveToGallery.js`, `saveToPhone.js`). You may want `daizo-` there.
