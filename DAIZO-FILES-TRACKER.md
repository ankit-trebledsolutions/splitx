# Daizo folder: file tracker

Folder: Downloads\Daizo code for Rajeev - 4 Dec 2026

Total files: 299. Done: 26 (documents, settings, pictures, sounds). Left: 273 (7 small drawings, 266 code files, read only when needed).


## (top level)

- [x] Notes for Rajeev - Nov 2026.md - What Rishi's side needs from the server and accounts, plus what changed in builds 6 to 11
- [x] Tasks module spec - Dec 2026.md - Design document for the new Tasks feature (server fields, screens, test checklist)

## daizo-app

- [x] .gitignore - List of things git must not save (downloaded packages, generated android/ios folders, signing keys)
- [x] App.js - The app's starting frame: wraps every screen in theme, branding, invites, sign-in, socket, calls and tour
- [x] app.json - App settings: name Daizo, version 1.1.0, iPhone build 12, Android build 2, permissions, invite-link domain
- [x] babel.config.js - Standard Expo code-translation setting, nothing custom
- [x] eas.json - Expo cloud build profiles: development, preview (APK), production
- [x] google-services.json - Firebase settings for Android push (project splix-e3191, package com.splity.app)
- [x] index.js - First file that runs: sets up the silent reminder-push task, then starts App.js
- [x] metro.config.js - Lets the app load .svg pictures as components
- [x] package-lock.json - Auto-generated exact version list for every package; not meant to be read by hand
- [x] package.json - List of packages the app uses (Expo 54, React Native 0.81.5, Stream video, Google sign-in, QR code)
- [x] README-iOS.txt - Step-by-step guide to build the iPhone app in Xcode and send it to TestFlight
- [x] RELEASE-SIGNING.md - Your own guide for signing Android release builds with a private key

## daizo-app\assets

- [x] icon.png - App icon: dark square with three coloured shapes (purple people, green tick, orange coins)
- [x] splash-ios.png - iPhone opening screen: the app icon in the middle of a white page

## daizo-app\modules\splix-alarm

- [ ] .gitignore - code, to be read only when needed
- [ ] expo-module.config.json - code, to be read only when needed
- [ ] index.js - code, to be read only when needed

## daizo-app\modules\splix-alarm\android

- [ ] build.gradle - code, to be read only when needed

## daizo-app\modules\splix-alarm\android\src\main

- [ ] AndroidManifest.xml - code, to be read only when needed

## daizo-app\modules\splix-alarm\android\src\main\java\expo\modules\splixalarm

- [ ] Alarm.kt - code, to be read only when needed
- [ ] AlarmActivity.kt - code, to be read only when needed
- [ ] AlarmEvents.kt - code, to be read only when needed
- [ ] AlarmNotifications.kt - code, to be read only when needed
- [ ] AlarmReceiver.kt - code, to be read only when needed
- [ ] AlarmScheduler.kt - code, to be read only when needed
- [ ] AlarmService.kt - code, to be read only when needed
- [ ] AlarmSound.kt - code, to be read only when needed
- [ ] AlarmStore.kt - code, to be read only when needed
- [ ] AppOnScreen.kt - code, to be read only when needed
- [ ] BootReceiver.kt - code, to be read only when needed
- [ ] CallActivity.kt - code, to be read only when needed
- [ ] CallCenter.kt - code, to be read only when needed
- [ ] CallNotifications.kt - code, to be read only when needed
- [ ] CallReceiver.kt - code, to be read only when needed
- [ ] CallService.kt - code, to be read only when needed
- [ ] CallStore.kt - code, to be read only when needed
- [ ] IncomingCall.kt - code, to be read only when needed
- [ ] ServerId.kt - code, to be read only when needed
- [ ] SplixAlarmModule.kt - code, to be read only when needed
- [ ] SplixMessagingService.kt - code, to be read only when needed

## daizo-app\modules\splix-alarm\android\src\main\res\drawable

- [ ] splix_alarm_bg.xml - code, to be read only when needed
- [ ] splix_alarm_button_primary.xml - code, to be read only when needed
- [ ] splix_alarm_button_secondary.xml - code, to be read only when needed
- [ ] splix_alarm_chip.xml - code, to be read only when needed
- [ ] splix_alarm_core.xml - code, to be read only when needed
- [ ] splix_alarm_ring.xml - code, to be read only when needed
- [ ] splix_call_accept.xml - code, to be read only when needed
- [ ] splix_call_decline.xml - code, to be read only when needed
- [ ] splix_ic_alarm.xml - code, to be read only when needed
- [ ] splix_ic_call.xml - code, to be read only when needed
- [ ] splix_ic_call_end.xml - code, to be read only when needed
- [ ] splix_ic_videocam.xml - code, to be read only when needed

## daizo-app\modules\splix-alarm\android\src\main\res\layout

- [ ] splix_alarm_activity.xml - code, to be read only when needed
- [ ] splix_call_activity.xml - code, to be read only when needed

## daizo-app\modules\splix-alarm\android\src\main\res\raw

- [x] splix_alarm.ogg - Sound: the alarm tone the Android app plays (now the new Daizo tone)

## daizo-app\modules\splix-alarm\android\src\main\res\values

- [ ] styles.xml - code, to be read only when needed

## daizo-app\modules\splix-alarm\android\src\test\java\expo\modules\splixalarm

- [ ] AlarmTest.kt - code, to be read only when needed
- [ ] CallTest.kt - code, to be read only when needed
- [ ] ServerIdTest.kt - code, to be read only when needed

## daizo-app\modules\splix-alarm\ios

- [ ] SplixAlarm.podspec - code, to be read only when needed
- [ ] SplixAlarmModule.swift - code, to be read only when needed

## daizo-app\modules\splix-alarm\ios\sounds

- [x] daizo_alarm_v2.caf - Sound: the new alarm tone as the iPhone app plays it

## daizo-app\modules\splix-alarm\tools

- [ ] make-sound.js - code, to be read only when needed

## daizo-app\plugins

- [ ] withPodsDeploymentTarget.js - code, to be read only when needed
- [ ] withReleaseSigning.js - code, to be read only when needed
- [ ] withSceneLifecycle.js - code, to be read only when needed

## daizo-app\sounds

- [x] daizo_alarm.caf - Sound: first Daizo alarm tone, iPhone format (cannot be read as text)
- [x] daizo_alarm.wav - Sound: first Daizo alarm tone, plain format
- [x] daizo_alarm_v2_bollywood.wav - Sound: the new Bollywood-style alarm tone
- [ ] make_alarm.py - code, to be read only when needed
- [ ] make_alarm_v2.py - code, to be read only when needed
- [x] splix_alarm_original.ogg - Sound: the old Splix alarm tone, kept as a backup

## daizo-app\src\api

- [ ] app.api.js - code, to be read only when needed
- [ ] attractions.api.js - code, to be read only when needed
- [ ] auth.api.js - code, to be read only when needed
- [ ] chat.api.js - code, to be read only when needed
- [ ] client.js - code, to be read only when needed
- [ ] direct.api.js - code, to be read only when needed
- [ ] gallery.api.js - code, to be read only when needed
- [ ] groups.api.js - code, to be read only when needed
- [ ] home.api.js - code, to be read only when needed
- [ ] itinerary.api.js - code, to be read only when needed
- [ ] notifications.api.js - code, to be read only when needed
- [ ] places.api.js - code, to be read only when needed
- [ ] reminders.api.js - code, to be read only when needed
- [ ] sessionToken.js - code, to be read only when needed
- [ ] stays.api.js - code, to be read only when needed
- [ ] stream.api.js - code, to be read only when needed
- [ ] support.api.js - code, to be read only when needed
- [ ] tasks.api.js - code, to be read only when needed
- [ ] trips.api.js - code, to be read only when needed
- [ ] wallet.api.js - code, to be read only when needed

## daizo-app\src\assets

- [x] daizo-logo.png - The Daizo logo used inside the app (same design as the icon)
- [ ] google.svg - small drawing (vector picture), not opened yet
- [x] invite-hero-1.jpg - Sample face photo used as decoration on the invite screen
- [x] invite-hero-2.jpg - Second sample face photo for the invite screen
- [ ] logo.svg - small drawing (vector picture), not opened yet
- [x] net-balance-bg.png - Green-to-blue background picture for the balance card
- [ ] net-balance-bg.svg - small drawing (vector picture), not opened yet
- [ ] splash-chevrons.svg - small drawing (vector picture), not opened yet
- [ ] splash-glow-original.svg - small drawing (vector picture), not opened yet
- [ ] splash-glow.svg - small drawing (vector picture), not opened yet
- [ ] wordmark.svg - small drawing (vector picture), not opened yet

## daizo-app\src\branding

- [ ] BrandingProvider.js - code, to be read only when needed

## daizo-app\src\components

- [ ] AiItineraryBanner.js - code, to be read only when needed
- [ ] AiItineraryModal.js - code, to be read only when needed
- [ ] AiWorkingCloud.js - code, to be read only when needed
- [ ] AiWorkingView.js - code, to be read only when needed
- [ ] AlarmPermissionSheet.js - code, to be read only when needed
- [ ] AlarmsOffBanner.js - code, to be read only when needed
- [ ] AppAlert.js - code, to be read only when needed
- [ ] AppearanceSheet.js - code, to be read only when needed
- [ ] AuthFooter.js - code, to be read only when needed
- [ ] AuthLayout.js - code, to be read only when needed
- [ ] Avatar.js - code, to be read only when needed
- [ ] BrandWordmark.js - code, to be read only when needed
- [ ] Button.js - code, to be read only when needed
- [ ] CalendarPanel.js - code, to be read only when needed
- [ ] CallBanner.js - code, to be read only when needed
- [ ] ChatMessage.js - code, to be read only when needed
- [ ] ChoiceChips.js - code, to be read only when needed
- [ ] DarkScreen.js - code, to be read only when needed
- [ ] DateChip.js - code, to be read only when needed
- [ ] DateField.js - code, to be read only when needed
- [ ] DestinationFields.js - code, to be read only when needed
- [ ] EmptyState.js - code, to be read only when needed
- [ ] FormSheet.js - code, to be read only when needed
- [ ] GradientButton.js - code, to be read only when needed
- [ ] ImageViewer.js - code, to be read only when needed
- [ ] InviteNotice.js - code, to be read only when needed
- [ ] ItineraryProgressStrip.js - code, to be read only when needed
- [ ] ItineraryRoadmap.js - code, to be read only when needed
- [ ] MemberAvatars.js - code, to be read only when needed
- [ ] MessageActionsSheet.js - code, to be read only when needed
- [ ] MonthScroller.js - code, to be read only when needed
- [ ] NewAttractionSheet.js - code, to be read only when needed
- [ ] NewItineraryDaySheet.js - code, to be read only when needed
- [ ] NewPhotoSheet.js - code, to be read only when needed
- [ ] NewStaySheet.js - code, to be read only when needed
- [ ] NewTaskSheet.js - code, to be read only when needed
- [ ] NoCreditsSheet.js - code, to be read only when needed
- [ ] PasteInviteCard.js - code, to be read only when needed
- [ ] pickerPanel.js - code, to be read only when needed
- [ ] PlaceDetailSheet.js - code, to be read only when needed
- [ ] PlaceholderScreen.js - code, to be read only when needed
- [ ] PlaceSearch.js - code, to be read only when needed
- [ ] PlaceSuggestions.js - code, to be read only when needed
- [ ] ReminderSheet.js - code, to be read only when needed
- [ ] ReviewStaySheet.js - code, to be read only when needed
- [ ] ScreenHeader.js - code, to be read only when needed
- [ ] SearchField.js - code, to be read only when needed
- [ ] SearchSelectField.js - code, to be read only when needed
- [ ] SectionHeader.js - code, to be read only when needed
- [ ] SelectField.js - code, to be read only when needed
- [ ] SetDestinationSheet.js - code, to be read only when needed
- [ ] SplixLogo.js - code, to be read only when needed
- [ ] StatTile.js - code, to be read only when needed
- [ ] StepperField.js - code, to be read only when needed
- [ ] SuccessBadge.js - code, to be read only when needed
- [ ] SwipeableRow.js - code, to be read only when needed
- [ ] SwipeToReply.js - code, to be read only when needed
- [ ] TaskSavedModal.js - code, to be read only when needed
- [ ] tasksUi.js - code, to be read only when needed
- [ ] TermsCheckbox.js - code, to be read only when needed
- [ ] TextField.js - code, to be read only when needed
- [ ] TimeStepper.js - code, to be read only when needed
- [ ] TimeWheel.js - code, to be read only when needed
- [ ] TypingDots.js - code, to be read only when needed
- [ ] UpdateWall.js - code, to be read only when needed
- [ ] VideoViewer.js - code, to be read only when needed
- [ ] VoiceNotePlayer.js - code, to be read only when needed
- [ ] VoiceRecorderBar.js - code, to be read only when needed

## daizo-app\src\config

- [ ] google.js - code, to be read only when needed
- [ ] invite.js - code, to be read only when needed

## daizo-app\src\constants

- [ ] aiItineraryOptions.js - code, to be read only when needed

## daizo-app\src\context

- [ ] ActiveCallProvider.js - code, to be read only when needed
- [ ] AuthContext.js - code, to be read only when needed
- [ ] SocketProvider.js - code, to be read only when needed
- [ ] StreamVideoProvider.js - code, to be read only when needed

## daizo-app\src\data

- [ ] dashboard.js - code, to be read only when needed
- [ ] profile.js - code, to be read only when needed
- [ ] regions.js - code, to be read only when needed
- [ ] support.js - code, to be read only when needed
- [ ] wallet.js - code, to be read only when needed

## daizo-app\src\hooks

- [ ] useAiItinerary.js - code, to be read only when needed
- [ ] useGroupPresence.js - code, to be read only when needed
- [ ] useIncomingCalls.js - code, to be read only when needed
- [ ] useKeyboardLift.js - code, to be read only when needed
- [ ] useKeyboardVisible.js - code, to be read only when needed
- [ ] useListFocus.js - code, to be read only when needed
- [ ] useMinuteTick.js - code, to be read only when needed
- [ ] usePlaceSearch.js - code, to be read only when needed
- [ ] usePlaceSuggestions.js - code, to be read only when needed
- [ ] usePushNotifications.js - code, to be read only when needed
- [ ] useReminderActions.js - code, to be read only when needed
- [ ] useReminderAlarms.js - code, to be read only when needed
- [ ] useSheetBottom.js - code, to be read only when needed
- [ ] useWallet.js - code, to be read only when needed

## daizo-app\src\invites

- [ ] InviteLinkProvider.js - code, to be read only when needed
- [ ] inviteLinks.js - code, to be read only when needed

## daizo-app\src\navigation

- [ ] MainTabs.js - code, to be read only when needed
- [ ] RootNavigator.js - code, to be read only when needed

## daizo-app\src\screens

- [ ] AddActivityScreen.js - code, to be read only when needed
- [ ] AddExpenseScreen.js - code, to be read only when needed
- [ ] AiItineraryPrefsScreen.js - code, to be read only when needed
- [ ] CallScreen.js - code, to be read only when needed
- [ ] CompleteProfileScreen.js - code, to be read only when needed
- [ ] ContactUsScreen.js - code, to be read only when needed
- [ ] ContributionsScreen.js - code, to be read only when needed
- [ ] CreateGroupScreen.js - code, to be read only when needed
- [ ] DirectChatScreen.js - code, to be read only when needed
- [ ] EditItineraryDayScreen.js - code, to be read only when needed
- [ ] EditProfileScreen.js - code, to be read only when needed
- [ ] EnterOtpScreen.js - code, to be read only when needed
- [ ] ExpenseDetailScreen.js - code, to be read only when needed
- [ ] ExpensesScreen.js - code, to be read only when needed
- [ ] FaceScanScreen.js - code, to be read only when needed
- [ ] FaqScreen.js - code, to be read only when needed
- [ ] ForgotPasswordScreen.js - code, to be read only when needed
- [ ] GroupActionScreen.js - code, to be read only when needed
- [ ] GroupChatScreen.js - code, to be read only when needed
- [ ] GroupDetailScreen.js - code, to be read only when needed
- [ ] GroupsScreen.js - code, to be read only when needed
- [ ] HomeScreen.js - code, to be read only when needed
- [ ] InviteFriendsScreen.js - code, to be read only when needed
- [ ] JoinGroupScreen.js - code, to be read only when needed
- [ ] LoginScreen.js - code, to be read only when needed
- [ ] MemberProfileScreen.js - code, to be read only when needed
- [ ] MyGroupsScreen.js - code, to be read only when needed
- [ ] MyReportsScreen.js - code, to be read only when needed
- [ ] MyTasksScreen.js - code, to be read only when needed
- [ ] NotificationDetailScreen.js - code, to be read only when needed
- [ ] NotificationsScreen.js - code, to be read only when needed
- [ ] OnboardingScreen.js - code, to be read only when needed
- [ ] PasswordChangedScreen.js - code, to be read only when needed
- [ ] PrivacyPolicyScreen.js - code, to be read only when needed
- [ ] ProfileScreen.js - code, to be read only when needed
- [ ] RegisterScreen.js - code, to be read only when needed
- [ ] ReminderAlertScreen.js - code, to be read only when needed
- [ ] RemindersScreen.js - code, to be read only when needed
- [ ] ReportDetailScreen.js - code, to be read only when needed
- [ ] ReportProblemScreen.js - code, to be read only when needed
- [ ] ResetPasswordScreen.js - code, to be read only when needed
- [ ] SplashScreen.js - code, to be read only when needed
- [ ] TaskDetailScreen.js - code, to be read only when needed
- [ ] TimerScreen.js - code, to be read only when needed
- [ ] TripsScreen.js - code, to be read only when needed
- [ ] UploadPhotosScreen.js - code, to be read only when needed
- [ ] WalletScreen.js - code, to be read only when needed

## daizo-app\src\screens\group

- [ ] AttractionsTab.js - code, to be read only when needed
- [ ] ChatTab.js - code, to be read only when needed
- [ ] ExpensesTab.js - code, to be read only when needed
- [ ] GalleryTab.js - code, to be read only when needed
- [ ] ItineraryTab.js - code, to be read only when needed
- [ ] RemindersTab.js - code, to be read only when needed
- [ ] StaysTab.js - code, to be read only when needed
- [ ] TasksTab.js - code, to be read only when needed

## daizo-app\src\screens\group\tasks

- [ ] ChoresList.js - code, to be read only when needed
- [ ] GroceryList.js - code, to be read only when needed
- [ ] PackingList.js - code, to be read only when needed
- [ ] PlainList.js - code, to be read only when needed
- [ ] WorkBoard.js - code, to be read only when needed

## daizo-app\src\theme

- [ ] index.js - code, to be read only when needed
- [ ] palettes.js - code, to be read only when needed
- [ ] ThemeContext.js - code, to be read only when needed

## daizo-app\src\tour

- [ ] steps.js - code, to be read only when needed
- [ ] TourOverlay.js - code, to be read only when needed
- [ ] TourProvider.js - code, to be read only when needed
- [ ] useTourTarget.js - code, to be read only when needed

## daizo-app\src\utils

- [ ] alarmChannel.js - code, to be read only when needed
- [ ] attachments.js - code, to be read only when needed
- [ ] clipboard.js - code, to be read only when needed
- [ ] contacts.js - code, to be read only when needed
- [ ] expenseCategory.js - code, to be read only when needed
- [ ] format.js - code, to be read only when needed
- [ ] googleSignIn.js - code, to be read only when needed
- [ ] groupTypes.js - code, to be read only when needed
- [ ] incomingCalls.js - code, to be read only when needed
- [ ] invite.js - code, to be read only when needed
- [ ] itineraryProgress.js - code, to be read only when needed
- [ ] notificationRoute.js - code, to be read only when needed
- [ ] presence.js - code, to be read only when needed
- [ ] profileValidation.js - code, to be read only when needed
- [ ] pushNotifications.js - code, to be read only when needed
- [ ] reminderAlarms.js - code, to be read only when needed
- [ ] reminderPushTask.js - code, to be read only when needed
- [ ] roadmapLayout.js - code, to be read only when needed
- [ ] saveToGallery.js - code, to be read only when needed
- [ ] saveToPhone.js - code, to be read only when needed
- [ ] serverId.js - code, to be read only when needed
- [ ] taskDetect.js - code, to be read only when needed
- [ ] taskEffects.js - code, to be read only when needed
- [ ] taskLists.js - code, to be read only when needed
- [ ] taskTimer.js - code, to be read only when needed
- [ ] time.js - code, to be read only when needed
- [ ] tripFlag.js - code, to be read only when needed
- [ ] video.js - code, to be read only when needed
