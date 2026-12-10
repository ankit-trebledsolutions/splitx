import React from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { spacing, useStyles, useTheme } from '../theme';

// Back chevron on the left, optional title, optional action icon on the right.
// rightAccent: the right icon sits in a filled green circle (the Save tick).
const ScreenHeader = ({ title, onBack, backIcon = 'chevron-back', rightIcon, onRightPress, rightAccent, rightBusy }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.row}>
      {onBack ? (
        <TouchableOpacity style={styles.iconButton} onPress={onBack} activeOpacity={0.7}>
          <Ionicons name={backIcon} size={22} color={theme.text} />
        </TouchableOpacity>
      ) : (
        <View style={styles.iconButton} />
      )}

      <Text style={styles.title} numberOfLines={1}>
        {title || ''}
      </Text>

      {rightIcon ? (
        <TouchableOpacity
          style={[styles.iconButton, rightAccent && { backgroundColor: theme.accentGreen, borderRadius: 18 }]}
          onPress={onRightPress}
          disabled={rightBusy}
          activeOpacity={0.7}
          accessibilityRole="button"
        >
          {rightBusy ? (
            <ActivityIndicator size="small" color={rightAccent ? '#04241A' : theme.text} />
          ) : (
            <Ionicons name={rightIcon} size={rightAccent ? 20 : 22} color={rightAccent ? '#04241A' : theme.text} />
          )}
        </TouchableOpacity>
      ) : (
        <View style={styles.iconButton} />
      )}
    </View>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  iconButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    textAlign: 'center',
    color: theme.text,
    fontSize: 16,
    fontWeight: '600',
  },
});

export default ScreenHeader;
