Daizo - building the iOS app in Xcode
=====================================

This folder is the source of the Daizo mobile app (Expo SDK 54,
React Native 0.81). There is no Xcode project in it yet: Expo generates the
"ios" folder from app.json in step 2.

Keep the folder somewhere without spaces in the path (for example
~/splitx-ios). Spaces break the build scripts.

Current iOS settings (all from app.json):
    App name      Daizo
    Bundle ID     com.daizo.app
    Version       1.1.0
    Build         10


1. SET UP THE MAC (once)
------------------------
a) Xcode 26 or newer (the plugins in plugins/ are written for Xcode 27).
   Reminder alarms use AlarmKit, which needs the iOS 26 SDK. Open Xcode
   once, accept the licence, and let it install the iOS platform
   (Xcode -> Settings -> Components).
b) Add the Apple Developer account: Xcode -> Settings -> Accounts -> + ->
   Apple ID.
c) In Terminal:
       xcode-select --install
       /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
       brew install node cocoapods
   Then check that "node -v" shows 20.19 or newer.

Google Sign-In needs no setup step any more: the real iOS URL scheme is
already in app.json.


2. GENERATE THE XCODE PROJECT
-----------------------------
In Terminal, inside this folder:
       npm ci
       npx expo prebuild --platform ios --clean
This creates the "ios" folder and runs pod install (a few minutes). If it
asks to continue, answer yes. Use "npm ci", not "npm install": the plugins
expect the exact Expo versions in package-lock.json. If you had an "ios"
folder from an older Splix copy, --clean replaces it (the old one used a
different bundle ID). Then:
       open ios/Daizo.xcworkspace
Always open the .xcworkspace, never the .xcodeproj.


3. SIGNING
----------
a) Left sidebar: click the blue "Daizo" project, then under TARGETS click
   "Daizo".
b) Signing & Capabilities tab: tick "Automatically manage signing" and pick
   the Team.
c) Bundle Identifier must be com.daizo.app.
d) The app already asks for two capabilities: Push Notifications and
   Associated Domains (applinks:srv2035255.hstgr.cloud, for invite links).
   With automatic signing Xcode adds them to the App ID. If it shows a
   red error for either one, click "Try Again" or add the capability on
   developer.apple.com -> Identifiers -> com.daizo.app.
e) General tab: Version and Build come from app.json (expo.version and
   expo.ios.buildNumber, currently 1.1.0 and 10). Every TestFlight upload
   needs a higher Build number than the last one: change buildNumber in
   app.json and run step 2 again, rather than editing it in Xcode.


4. MAKE THE BUILD (pick one)
----------------------------
A) Straight onto an iPhone (quickest test)
   1. Product -> Scheme -> Edit Scheme... -> Run -> Info ->
      Build Configuration = Release.
      (In Debug the app opens the Expo "scan QR code" screen, not Daizo.)
   2. Plug in the iPhone, unlock it, tap "Trust This Computer".
   3. On the iPhone: Settings -> Privacy & Security -> Developer Mode -> On
      (it restarts).
   4. Pick the iPhone in the device menu at the top of Xcode and press Run.

B) TestFlight (to share with others)
   1. https://appstoreconnect.apple.com -> Apps -> + -> New App
      (skip if the Daizo app already exists there)
        Platform: iOS
        Name: Daizo (pick another if taken)
        Bundle ID: com.daizo.app
        SKU: anything, e.g. daizo-ios-001
   2. Xcode device menu -> "Any iOS Device (arm64)".
   3. Product -> Archive (5-15 minutes).
   4. Organizer opens -> select the archive -> Distribute App ->
      App Store Connect -> keep the defaults -> Upload.
   5. Wait for Apple's "completed processing" email (10-30 minutes), then
      open the app's TestFlight tab. The export-compliance question is
      already answered in app.json, so it should not ask.
   6. Add testers:
        Internal Testing: people in the App Store Connect team, no review.
        External Testing: any email, after Apple's beta review (about a day).
   7. Testers install the TestFlight app and accept the invite.


5. PUSH NOTIFICATIONS (once per bundle ID)
------------------------------------------
The app's notifications go through Expo, so Expo needs an Apple push key
for com.daizo.app:
       npx eas-cli credentials --platform ios
Log in with the Expo account that owns the project, pick the "production"
profile, then the Push Notifications option, and let it create a new key
(or reuse the team's existing one). Until this is done, iPhones get no
notifications.


TROUBLESHOOTING
---------------
- App opens the "scan QR code" screen:
    it was built in Debug. Set the scheme to Release (step 4A.1).
- "withSceneLifecycle: AppDelegate template changed" during prebuild:
    the Expo packages are not the locked versions. Delete node_modules,
    run "npm ci", then step 2 again.
- "PhaseScriptExecution failed" on "Bundle React Native code and images":
    Xcode cannot find Node. In this folder run
        echo 'export NODE_BINARY=$(command -v node)' > ios/.xcode.env.local
    and build again.
- pod install failed:
        cd ios && pod install --repo-update
- "Bundle identifier is not available":
    another Apple account owns com.daizo.app. Change ios.bundleIdentifier in
    app.json, then run step 2 again. The iOS client in Google Cloud Console
    and the server's IOS_APP_IDS setting must use the same bundle ID.
- Google login fails on iPhone:
    the iOS OAuth client in Google Cloud Console must have bundle ID
    com.daizo.app.
- Invite links open Safari instead of the app:
    the server must be running the latest backend, which serves
    /.well-known/apple-app-site-association. Its IOS_APP_IDS setting
    (default QRLU236DNK.com.daizo.app) must match the Team ID that signs
    the app. That is a server setting, not an Xcode one.
- After any change to app.json:
        npx expo prebuild --platform ios --clean
    then reopen ios/Daizo.xcworkspace.

Good to know: on iOS 26 and newer, reminders ring like a Clock alarm
through AlarmKit (the app asks for permission the first time). On older
iOS they arrive as ordinary notifications. Phone-style ringing for group
calls is Android only; on iPhone a call arrives as a notification.
