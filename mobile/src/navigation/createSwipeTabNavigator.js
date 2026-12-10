import React, { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  CommonActions,
  TabRouter,
  createNavigatorFactory,
  useNavigationBuilder,
} from '@react-navigation/native';
import { BottomTabBar } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SwipePager from '../components/SwipePager';

/**
 * The bottom tabs, with pages a finger can swipe between (SwipePager).
 *
 * A stand-in for createBottomTabNavigator that takes the same screens and
 * the same tab bar options (it draws the library's own BottomTabBar), so the
 * bar looks and behaves as before: a tap on a tab, `navigate('Groups')`,
 * focus and blur, and Back to the first tab all work as they did. Only the
 * pages differ: they sit side by side and follow the finger.
 */
const SwipeTabNavigator = ({
  id,
  initialRouteName,
  backBehavior,
  children,
  screenListeners,
  screenOptions,
  sceneContainerStyle,
}) => {
  const { state, descriptors, navigation, NavigationContent } = useNavigationBuilder(TabRouter, {
    id,
    initialRouteName,
    backBehavior,
    children,
    screenListeners,
    screenOptions,
  });
  const insets = useSafeAreaInsets();

  // A swipe that settles on a page is the same as a tap on its tab.
  const onIndexChange = useCallback(
    (index) => {
      const route = state.routes[index];
      if (!route) return;
      navigation.dispatch({
        ...CommonActions.navigate({ name: route.name, merge: true }),
        target: state.key,
      });
    },
    [navigation, state.key, state.routes]
  );

  return (
    <NavigationContent>
      <View style={styles.frame}>
        <SwipePager
          index={state.index}
          count={state.routes.length}
          pageKey={(i) => state.routes[i].key}
          renderPage={(i) => descriptors[state.routes[i].key].render()}
          onIndexChange={onIndexChange}
          style={sceneContainerStyle}
        />
        <BottomTabBar state={state} navigation={navigation} descriptors={descriptors} insets={insets} />
      </View>
    </NavigationContent>
  );
};

const styles = StyleSheet.create({
  frame: { flex: 1 },
});

export default createNavigatorFactory(SwipeTabNavigator);
