# Daizo code handover, 10 Dec 2026 (iOS build 33)

This zip is the **complete, final app code**: your 10 Dec drop merged with everything we changed after build 29. It is the same code as iOS build 33 on TestFlight. The `ios/` and `android/` folders are not included on purpose; `expo prebuild` generates them.

## Rules
1. Start from this zip only. Do not use your own copy or any older zip, or the changes below will be lost.
2. Do not change any screen, text, colour or layout. Android must look and behave exactly like the iPhone app.
3. Package name stays `com.daizo.app` (your change, kept). Raise `android.versionCode` in app.json above the last one you built (it is 8 now).
4. Sign with the release key as in RELEASE-SIGNING.md, never the debug key.
5. If something fails to build on Android, fix only the build problem and tell Rishi what you changed.

## Build
```
npm ci
npx expo prebuild --platform android --clean
cd android
./gradlew assembleRelease     (APK for testing)
./gradlew bundleRelease       (AAB for Play Store)
```

## Your 10 Dec drop: all of it is in
- Sign-up email OTP fix
- Swipe between tabs: your `SwipePager` with react-native-gesture-handler, in the group screen and the bottom tabs (`createSwipeTabNavigator`)
- Gallery: swipe between photos in the viewer
- Attractions search bar UI
- Stacked chat notifications with Reply, Mark as read and Mute (Android, `ChatNotifications.kt`)
- Google login intent (NO_ACCOUNT on the Log in screen)
- Android package `com.daizo.app` and the new google-services.json

## What we changed on top
1. **Tab swipe:** we had built our own swipe for the group tabs. Yours is better, so ours is removed and only your `SwipePager` is used. One addition: on a wide screen (width 600 or more, for example a foldable opened flat) the group screen shows the tabs on the left and the chat on the right, and the left pane now also swipes through its tabs with your `SwipePager` (same props, `pageKeys` without chat).
2. **AppSwitch:** new `src/components/AppSwitch.js`, an app-drawn on/off switch used instead of React Native's Switch on every screen (the iOS 26 system switch drew off-centre). Same look on Android.
3. **My Groups:** the filter icon in the top bar is removed (it only opened Profile). Search stays.
4. **App icon:** the logo is larger inside the icon (`assets/icon.png`, zoomed 1.28x) to match other apps' padding. The Android adaptive icon (`assets/adaptive-icon.png`) is unchanged because Android already crops it tighter.

## Please check on Android
- Swipe through the bottom tabs and the group tabs, starting on lists, cards and empty space. Vertical scrolling and the chip rows must still work, and a right swipe on a chat message must still reply.
- The guided tour in a group: on the iPhone simulator, the first "Chat" step highlighted the back button instead of the Chat tab once. Check whether the tour points at the right tabs now that the tabs are swipe pages, and fix it in the tour target if not.

## Server
Nothing new needed for this build.
