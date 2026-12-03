Splix - building the iOS app in Xcode
=====================================

This folder is the source of the Splix mobile app (Expo SDK 54,
React Native 0.81). There is no Xcode project in it yet: Expo generates the
"ios" folder from app.json in step 3.

Keep the folder somewhere without spaces in the path (for example
~/splitx-ios). Spaces break the build scripts.


1. SET UP THE MAC (once)
------------------------
a) Xcode 16.1 or newer. Open it once, accept the licence, and let it install
   the iOS platform (Xcode -> Settings -> Components).
b) Add the Apple Developer account: Xcode -> Settings -> Accounts -> + ->
   Apple ID.
c) In Terminal:
       xcode-select --install
       /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
       brew install node cocoapods
   Then check that "node -v" shows 20.19 or newer.


2. FIX GOOGLE SIGN-IN
---------------------
app.json still has a placeholder for the iOS Google Sign-In URL scheme.
Without the real value, "Sign in with Google" fails on iPhone.
In Terminal, inside this folder:
       cd ~/splitx-ios
       sed -i '' 's/PASTE-YOUR-IOS-CLIENT-ID-PREFIX/767903745715-drmqg33t25j26vt5prfjtrkjeiqi75k9/' app.json
(Do not edit app.json in TextEdit: it changes the quote marks and breaks it.)


3. GENERATE THE XCODE PROJECT
-----------------------------
       npm ci
       npx expo prebuild --platform ios
This creates the "ios" folder and runs pod install (a few minutes). If it
asks to continue, answer yes. Then:
       open ios/Splix.xcworkspace
Always open the .xcworkspace, never the .xcodeproj.


4. SIGNING
----------
a) Left sidebar: click the blue "Splix" project, then under TARGETS click
   "Splix".
b) Signing & Capabilities tab: tick "Automatically manage signing" and pick
   the Team.
c) Bundle Identifier must be com.splity.app.
d) General tab: Version and Build come from app.json (expo.version and
   expo.ios.buildNumber, currently 1.1.0 and 2). Every TestFlight upload
   needs a higher Build number than the last one: change buildNumber in
   app.json and run step 3 again, rather than editing it in Xcode.


5. MAKE THE BUILD (pick one)
----------------------------
A) Straight onto an iPhone (quickest test)
   1. Product -> Scheme -> Edit Scheme... -> Run -> Info ->
      Build Configuration = Release.
      (In Debug the app opens the Expo "scan QR code" screen, not Splix.)
   2. Plug in the iPhone, unlock it, tap "Trust This Computer".
   3. On the iPhone: Settings -> Privacy & Security -> Developer Mode -> On
      (it restarts).
   4. Pick the iPhone in the device menu at the top of Xcode and press Run.

B) TestFlight (to share with others)
   1. https://appstoreconnect.apple.com -> Apps -> + -> New App
        Platform: iOS
        Name: Splix (pick another if taken)
        Bundle ID: com.splity.app
        SKU: anything, e.g. splix-ios-001
   2. Xcode device menu -> "Any iOS Device (arm64)".
   3. Product -> Archive (5-15 minutes).
   4. Organizer opens -> select the archive -> Distribute App ->
      App Store Connect -> keep the defaults -> Upload.
   5. Wait for Apple's "completed processing" email (10-30 minutes), then
      open the app's TestFlight tab. If it says "Missing Compliance", choose
      "None of the algorithms mentioned above" (the app only uses HTTPS).
   6. Add testers:
        Internal Testing: people in the App Store Connect team, no review.
        External Testing: any email, after Apple's beta review (about a day).
   7. Testers install the TestFlight app and accept the invite.


6. PUSH NOTIFICATIONS (once)
----------------------------
The app's notifications go through Expo, so Expo needs an Apple push key:
       npx eas-cli credentials --platform ios
Log in with the Expo account that owns the project, pick the "production"
profile, then the Push Notifications option, and let it create a new key.
Until this is done, iPhones get no notifications.


TROUBLESHOOTING
---------------
- App opens the "scan QR code" screen:
    it was built in Debug. Set the scheme to Release (step 5A.1).
- "PhaseScriptExecution failed" on "Bundle React Native code and images":
    Xcode cannot find Node. In this folder run
        echo 'export NODE_BINARY=$(command -v node)' > ios/.xcode.env.local
    and build again.
- pod install failed:
        cd ios && pod install --repo-update
- "Bundle identifier is not available":
    another Apple account owns com.splity.app. Change ios.bundleIdentifier in
    app.json, then run step 3 again with --clean. The iOS client in Google
    Cloud Console must use the same bundle ID.
- Google login fails on iPhone:
    check step 2 was done, and that the iOS client in Google Cloud Console
    has bundle ID com.splity.app.
- After any change to app.json:
        npx expo prebuild --platform ios --clean
    then reopen ios/Splix.xcworkspace.

Good to know: reminder alarms and phone-style ringing for group calls are
Android only. On iPhone they arrive as ordinary notifications.
