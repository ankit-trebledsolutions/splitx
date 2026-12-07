import React from 'react';
import { View, Image, StyleSheet } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import SplixLogo from '../components/SplixLogo';
import BrandWordmark from '../components/BrandWordmark';
import SplashGlow from '../assets/splash-glow.svg';
import { useBranding } from '../branding/BrandingProvider';

const SplashScreen = () => {
  const { logoUrl, isDefaultName } = useBranding();
  // The Daizo logo with its name and tagline (the same picture as the iOS
  // launch screen), unless the admin panel set its own logo or name: then the
  // logo and name from there, as before (see BrandWordmark).
  const ownBrand = !logoUrl && isDefaultName !== false;
  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <SplashGlow
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid slice"
        style={StyleSheet.absoluteFill}
      />
      {ownBrand ? (
        <Image source={require('../assets/daizo-lockup.png')} style={styles.lockup} resizeMode="contain" />
      ) : (
        <View style={styles.brandRow}>
          <SplixLogo size={88} />
          <BrandWordmark height={56} />
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockup: { width: 300, height: 88 },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
});

export default SplashScreen;
