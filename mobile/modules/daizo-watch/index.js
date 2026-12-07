import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

/**
 * The iPhone side of the Apple Watch app (ios/DaizoWatchModule.swift).
 * Null on Android and on builds made before this module existed.
 *
 *   isWatchAppInstalled()  a paired watch has the Daizo app
 *   sendContext(context)   { token, apiBase, userName, groups } to the watch; {} signs it out
 */
export default Platform.OS === 'ios' ? requireOptionalNativeModule('DaizoWatch') : null;
