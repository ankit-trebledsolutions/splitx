import React from 'react';
import { View, StyleSheet } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import SplixLogo from '../components/SplixLogo';
import BrandWordmark from '../components/BrandWordmark';
import SplashGlow from '../assets/splash-glow.svg';

const SplashScreen = () => (
  <View style={styles.container}>
    <StatusBar style="light" />
    <SplashGlow
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid slice"
      style={StyleSheet.absoluteFill}
    />
    {/* The logo and name as set in the admin panel; the Daizo icon and name until
        an owner changes them (see BrandWordmark). */}
    <View style={styles.brandRow}>
      <SplixLogo size={88} />
      <BrandWordmark height={56} />
    </View>
  </View>
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
});

export default SplashScreen;
