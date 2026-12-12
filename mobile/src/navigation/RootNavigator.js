import React, { useEffect, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../context/AuthContext';
import usePushNotifications from '../hooks/usePushNotifications';
import useReminderAlarms from '../hooks/useReminderAlarms';
import useIncomingCalls from '../hooks/useIncomingCalls';
import { useTheme } from '../theme';
import SplashScreen from '../screens/SplashScreen';
import LoginScreen from '../screens/LoginScreen';
import OnboardingScreen, { ONBOARDING_SEEN_KEY, markOnboardingSeen } from '../screens/OnboardingScreen';
import RegisterScreen from '../screens/RegisterScreen';
import ForgotPasswordScreen from '../screens/ForgotPasswordScreen';
import EnterOtpScreen from '../screens/EnterOtpScreen';
import ResetPasswordScreen from '../screens/ResetPasswordScreen';
import PasswordChangedScreen from '../screens/PasswordChangedScreen';
import CompleteProfileScreen from '../screens/CompleteProfileScreen';
import MainTabs from './MainTabs';
import GroupActionScreen from '../screens/GroupActionScreen';
import CreateGroupScreen from '../screens/CreateGroupScreen';
import InviteFriendsScreen from '../screens/InviteFriendsScreen';
import JoinGroupScreen from '../screens/JoinGroupScreen';
import GroupChatScreen from '../screens/GroupChatScreen';
import DirectChatScreen from '../screens/DirectChatScreen';
import GroupDetailScreen from '../screens/GroupDetailScreen';
import MemberProfileScreen from '../screens/MemberProfileScreen';
import AddExpenseScreen from '../screens/AddExpenseScreen';
import ExpenseDetailScreen from '../screens/ExpenseDetailScreen';
import EditProfileScreen from '../screens/EditProfileScreen';
import NotificationsScreen from '../screens/NotificationsScreen';
import NotificationDetailScreen from '../screens/NotificationDetailScreen';
import EditItineraryDayScreen from '../screens/EditItineraryDayScreen';
import AddActivityScreen from '../screens/AddActivityScreen';
import AiItineraryPrefsScreen from '../screens/AiItineraryPrefsScreen';
import UploadPhotosScreen from '../screens/UploadPhotosScreen';
import FaceScanScreen from '../screens/FaceScanScreen';
import TaskDetailScreen from '../screens/TaskDetailScreen';
import TimerScreen from '../screens/TimerScreen';
import RemindersScreen from '../screens/RemindersScreen';
import ContributionsScreen from '../screens/ContributionsScreen';
import ContactUsScreen from '../screens/ContactUsScreen';
import DeleteAccountScreen from '../screens/DeleteAccountScreen';
import PhoneLoginScreen from '../screens/PhoneLoginScreen';
import ReportProblemScreen from '../screens/ReportProblemScreen';
import MyReportsScreen from '../screens/MyReportsScreen';
import ReportDetailScreen from '../screens/ReportDetailScreen';
import WalletScreen from '../screens/WalletScreen';
import CallScreen from '../screens/CallScreen';
import FaqScreen from '../screens/FaqScreen';
import PrivacyPolicyScreen from '../screens/PrivacyPolicyScreen';
import ReminderAlertScreen from '../screens/ReminderAlertScreen';
import AddPersonalExpenseScreen from '../screens/AddPersonalExpenseScreen';
import PersonalExpenseScreen from '../screens/PersonalExpenseScreen';
import SpendingCategoryScreen from '../screens/SpendingCategoryScreen';
import TrendsScreen from '../screens/TrendsScreen';
import BudgetsScreen from '../screens/BudgetsScreen';

const Stack = createNativeStackNavigator();

const MIN_SPLASH_MS = 1500;

const RootNavigator = () => {
  const theme = useTheme();
  const { user, isLoading } = useAuth();
  const [splashDone, setSplashDone] = useState(false);
  // Whether this phone has seen the intro slides; null while that is read,
  // which the splash screen covers. Storage that cannot be read counts as
  // seen: better to miss the slides than to show them on every launch.
  const [onboardingSeen, setOnboardingSeen] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => setSplashDone(true), MIN_SPLASH_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    AsyncStorage.getItem(ONBOARDING_SEEN_KEY)
      .then((value) => setOnboardingSeen(value === '1'))
      .catch(() => setOnboardingSeen(true));
  }, []);

  // Anyone signed in has no need of the intro: someone updating the app while
  // signed in never sees it, and signing out later goes straight to Login.
  useEffect(() => {
    if (!user) return;
    setOnboardingSeen(true);
    markOnboardingSeen();
  }, [user]);

  const ready = Boolean(user) && !isLoading && splashDone;
  usePushNotifications({ userId: user?._id, ready });
  // After the push hook: its notification prompt goes first (see the hook).
  useReminderAlarms({ userId: user?._id, ready });
  useIncomingCalls({ userId: user?._id, ready });

  if (isLoading || !splashDone || onboardingSeen === null) {
    return <SplashScreen />;
  }

  return (
    <Stack.Navigator
      screenOptions={{
        headerTintColor: theme.text,
        headerTitleStyle: { fontWeight: '600' },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: theme.background },
      }}
    >
      {/* `=== false`, not falsy: a user saved on the phone before the server
          sent this flag must not be held here while offline. The next answer
          from the server refreshes it. */}
      {/* Only a missing username holds sign-up here now (it is picked automatically);
          a missing phone number can be added later in Edit Profile. */}
      {user && user.profileComplete === false && !user.username ? (
        <Stack.Screen
          name="CompleteProfile"
          component={CompleteProfileScreen}
          options={{ headerShown: false, gestureEnabled: false }}
        />
      ) : user ? (
        <>
          <Stack.Screen name="MainTabs" component={MainTabs} options={{ headerShown: false }} />
          <Stack.Screen
            name="GroupAction"
            component={GroupActionScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="CreateGroup"
            component={CreateGroupScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="GroupInvite"
            component={InviteFriendsScreen}
            options={{ headerShown: false, gestureEnabled: false }}
          />
          <Stack.Screen
            name="InviteFriends"
            component={InviteFriendsScreen}
            options={{ headerShown: false }}
          />
          {/* Where an invite link lands. Opened by MainTabs (see src/invites). */}
          <Stack.Screen
            name="JoinGroup"
            component={JoinGroupScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="GroupChat"
            component={GroupChatScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="DirectChat"
            component={DirectChatScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="GroupDetail"
            component={GroupDetailScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AddPersonalExpense"
            component={AddPersonalExpenseScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="PersonalExpense"
            component={PersonalExpenseScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="SpendingCategory"
            component={SpendingCategoryScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="SpendingTrends"
            component={TrendsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="Budgets"
            component={BudgetsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="MemberProfile"
            component={MemberProfileScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AddExpense"
            component={AddExpenseScreen}
            // Slides up like a modal but stays in the same stack: as a real
            // fullScreenModal the alert, the camera and the photo picker opened
            // behind it, so Scan a bill did nothing on iPhone (Dec 2026).
            options={{ headerShown: false, animation: 'slide_from_bottom', gestureEnabled: false }}
          />
          <Stack.Screen
            name="ExpenseDetail"
            component={ExpenseDetailScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="EditProfile"
            component={EditProfileScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="Notifications"
            component={NotificationsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="NotificationDetail"
            component={NotificationDetailScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="EditItineraryDay"
            component={EditItineraryDayScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AddActivity"
            component={AddActivityScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="AiItineraryPrefs"
            component={AiItineraryPrefsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="UploadPhotos"
            component={UploadPhotosScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="FaceScan"
            component={FaceScanScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="TaskDetail"
            component={TaskDetailScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="Timer"
            component={TimerScreen}
            options={{ headerShown: false, animation: 'slide_from_bottom' }}
          />
          <Stack.Screen
            name="Reminders"
            component={RemindersScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="ReminderAlert"
            component={ReminderAlertScreen}
            options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade' }}
          />
          <Stack.Screen
            name="Contributions"
            component={ContributionsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="Call"
            component={CallScreen}
            options={{ headerShown: false, gestureEnabled: false }}
          />
          <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} options={{ headerShown: false }} />
          <Stack.Screen name="ConfirmPhone" component={PhoneLoginScreen} initialParams={{ mode: 'link' }} options={{ headerShown: false }} />
          <Stack.Screen
            name="ContactUs"
            component={ContactUsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="ReportProblem"
            component={ReportProblemScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="MyReports"
            component={MyReportsScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="ReportDetail"
            component={ReportDetailScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen name="Wallet" component={WalletScreen} options={{ headerShown: false }} />
          <Stack.Screen name="Faq" component={FaqScreen} options={{ headerShown: false }} />
          <Stack.Screen
            name="PrivacyPolicy"
            component={PrivacyPolicyScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="TermsOfService"
            component={PrivacyPolicyScreen}
            options={{ headerShown: false }}
          />
        </>
      ) : (
        <>
          {/* First launch only: the intro slides, then sign-in. Signing out
              later lands on Login, as the slides are marked seen by then. */}
          {!onboardingSeen ? (
            <Stack.Screen
              name="Onboarding"
              component={OnboardingScreen}
              options={{ headerShown: false, animation: 'fade' }}
            />
          ) : null}
          <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
          <Stack.Screen name="Register" component={RegisterScreen} options={{ headerShown: false }} />
          <Stack.Screen name="PhoneLogin" component={PhoneLoginScreen} options={{ headerShown: false }} />
          <Stack.Screen
            name="ForgotPassword"
            component={ForgotPasswordScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="EnterOtp"
            component={EnterOtpScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="ResetPassword"
            component={ResetPasswordScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="PasswordChanged"
            component={PasswordChangedScreen}
            options={{ headerShown: false }}
          />
          {/* Linked from the sign-up checkbox, so readable before signing in. */}
          <Stack.Screen
            name="TermsOfService"
            component={PrivacyPolicyScreen}
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="PrivacyPolicy"
            component={PrivacyPolicyScreen}
            options={{ headerShown: false }}
          />
        </>
      )}
    </Stack.Navigator>
  );
};

export default RootNavigator;
