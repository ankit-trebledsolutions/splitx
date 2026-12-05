import React from 'react';
import { View, StyleSheet } from 'react-native';
import { spacing, useStyles } from '../theme';

/**
 * The "–" at the top of a bottom sheet, and the strip around it that takes
 * the pull-down that closes the sheet (useSheetDrag). Anything passed in
 * (a title row) is part of the strip too.
 *
 *   const drag = useSheetDrag({ visible, onClose });
 *   <Animated.View style={[styles.sheet, drag.sheetStyle]}>
 *     <SheetHandle drag={drag}>title</SheetHandle>
 *     <ScrollView>…</ScrollView>        never inside the strip
 */
const SheetHandle = ({ drag, children, style, grabberStyle }) => {
  const styles = useStyles(makeStyles);
  // Without `drag` it is only the "–": for a sheet that takes the pull as a whole.
  return (
    <View {...drag?.handleProps} style={style}>
      <View style={[styles.grabber, grabberStyle]} />
      {children}
    </View>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  grabber: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.overlayBold,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
});

export default SheetHandle;
