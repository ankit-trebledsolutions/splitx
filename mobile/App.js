import React, { useMemo } from 'react';
import { NavigationContainer, DarkTheme, DefaultTheme } from '@react-navigation/native';
import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import gestureHandler from './src/utils/gestureHandler';
import { ThemeProvider, useTheme } from './src/theme';
import { BrandingProvider } from './src/branding/BrandingProvider';
import { InviteLinkProvider } from './src/invites/InviteLinkProvider';
import { AuthProvider } from './src/context/AuthContext';
import { SocketProvider } from './src/context/SocketProvider';
import { StreamVideoProvider } from './src/context/StreamVideoProvider';
import { ActiveCallProvider } from './src/context/ActiveCallProvider';
import { TourProvider } from './src/tour/TourProvider';
import TourOverlay from './src/tour/TourOverlay';
import RootNavigator from './src/navigation/RootNavigator';
import { AppAlertHost } from './src/components/AppAlert';
import { AlarmPermissionHost } from './src/components/AlarmPermissionSheet';
import { NoCreditsHost } from './src/components/NoCreditsSheet';
import { UpdateWallHost } from './src/components/UpdateWall';
import CurrencyGate from './src/components/CurrencyGate';

// Everything below the theme provider. The navigator's own colours follow the
// palette too, so the frame behind a screen during a transition is never the
// wrong shade.
const AppShell = () => {
  const theme = useTheme();
  const navigationTheme = useMemo(() => {
    const base = theme.isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: theme.accentGreen,
        background: theme.background,
        card: theme.card,
        text: theme.text,
        border: theme.border,
        notification: theme.accentGreen,
      },
    };
  }, [theme]);

  return (
    <SafeAreaProvider>
      {/* Name and logo first: the splash screen, drawn while the session is
          restored, already shows them. Invite links are caught from the very
          start too, signed in or not (see src/invites). */}
      <BrandingProvider>
        <InviteLinkProvider>
          <AuthProvider>
            <CurrencyGate>
            <TourProvider>
              <SocketProvider>
                <StreamVideoProvider>
                  <ActiveCallProvider>
                    <NavigationContainer theme={navigationTheme}>
                      <StatusBar style={theme.statusBar} />
                      <RootNavigator />
                      {/* In here, not with the hosts below: its button opens Contact Us. */}
                      <NoCreditsHost />
                    </NavigationContainer>
                  </ActiveCallProvider>
                </StreamVideoProvider>
              </SocketProvider>
              {/* After the navigator, so the guided tour's spotlight draws over
                  every screen and the tab bar. Alerts and sheets below are Modals
                  and stay above it. */}
              <TourOverlay />
            </TourProvider>
            </CurrencyGate>
          </AuthProvider>
        </InviteLinkProvider>
      </BrandingProvider>
      <AlarmPermissionHost />
      <AppAlertHost />
      {/* Last, so it draws over everything: a build that is too old is held
          here, signed in or not, until a newer one is installed. */}
      <UpdateWallHost />
    </SafeAreaProvider>
  );
};

// The gesture library's root, which the swipes between tabs need (see
// SwipePager). A plain view on a build made before the library was added.
const GestureRoot = gestureHandler ? gestureHandler.GestureHandlerRootView : View;

export default function App() {
  return (
    <GestureRoot style={{ flex: 1 }}>
      <ThemeProvider>
        <AppShell />
      </ThemeProvider>
    </GestureRoot>
  );
}
