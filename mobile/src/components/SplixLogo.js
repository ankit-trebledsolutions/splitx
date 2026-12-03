import React from 'react';
import { Image } from 'react-native';
import { useBranding } from '../branding/BrandingProvider';

// The app's logo: the one uploaded in the admin panel (General Settings >
// Branding) when there is one, otherwise the Daizo icon. An uploaded logo is
// drawn whole in the same square, never cropped, so a mark that is not round
// keeps its shape.
const SplixLogo = ({ size = 96 }) => {
  const { logoUrl } = useBranding();
  return (
    <Image
      source={logoUrl ? { uri: logoUrl } : require('../assets/daizo-logo.png')}
      style={{ width: size, height: size }}
      resizeMode="contain"
    />
  );
};

export default SplixLogo;
