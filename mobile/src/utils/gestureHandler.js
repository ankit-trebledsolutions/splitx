import { NativeModules, TurboModuleRegistry } from 'react-native';

/**
 * react-native-gesture-handler, or null on an installed build made before it
 * was added. Its JS throws as soon as it is imported when the native half is
 * missing, so it is only required once the native module is known to be there.
 *
 * Used for the swipes between tabs (SwipePager): the gesture library decides
 * on the UI thread, the moment a finger moves, whether a drag is sideways (a
 * page change) or up and down (the list under the finger scrolls). Without it
 * the pager falls back to the JS responder system, which works but loses the
 * drag to a scrolling list whenever the finger drifts up or down a little.
 */
const hasNativeModule = () => {
  try {
    return Boolean(
      TurboModuleRegistry.get('RNGestureHandlerModule') || NativeModules.RNGestureHandlerModule
    );
  } catch {
    return false;
  }
};

let gestureHandler = null;
if (hasNativeModule()) {
  try {
    // eslint-disable-next-line global-require
    gestureHandler = require('react-native-gesture-handler');
  } catch {
    gestureHandler = null;
  }
}

export default gestureHandler;
