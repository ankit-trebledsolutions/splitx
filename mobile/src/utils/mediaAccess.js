import { Linking } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import AppAlert from '../components/AppAlert';

// Picking photos needs no permission: the system photo picker (iOS 14+,
// Android 13+) runs outside the app and hands back only what was chosen.
// Asking for full library access first used to block people who had once
// tapped Don't Allow, because iOS never asks twice. Only the camera asks.

// True when the camera can be used. If it was turned off, offers Settings.
export const ensureCamera = async (why) => {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (permission.granted) return true;
  AppAlert.alert('Camera is off for Daizo', `Turn on Camera for Daizo in Settings to ${why}.`, [
    { text: 'Not now', style: 'cancel' },
    { text: 'Open Settings', onPress: () => Linking.openSettings() },
  ]);
  return false;
};

// iPhone photos are HEIC. Without this the picker hands the HEIC file over as
// it is, which the server's face matching and bill reading cannot open (Android
// already sends JPEG). Compatible makes iOS give a JPEG (and H.264 for videos).
export const PICK_COMPATIBLE = {
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
};
