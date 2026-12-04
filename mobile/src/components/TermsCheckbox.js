import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { spacing, useStyles } from '../theme';
import { useNavigation } from '@react-navigation/native';

// "I agree to the Terms of Service and Privacy Policy" row with a round
// checkbox, shown under the sign-up fields. Each name opens its document.
const TermsCheckbox = ({ checked, onToggle }) => {
  const styles = useStyles(makeStyles);
  const navigation = useNavigation();
  return (
    <View style={styles.row}>
      <TouchableOpacity
        style={[styles.box, checked && styles.boxChecked]}
        onPress={onToggle}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      >
        {checked ? <Ionicons name="checkmark" size={15} color="#04121C" /> : null}
      </TouchableOpacity>
      <Text style={styles.text}>
        I agree to the{' '}
        <Text style={styles.link} onPress={() => navigation.navigate('TermsOfService')}>
          Terms of Service
        </Text>{' '}
        and{' '}
        <Text style={styles.link} onPress={() => navigation.navigate('PrivacyPolicy')}>
          Privacy Policy
        </Text>
      </Text>
    </View>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  box: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxChecked: {
    backgroundColor: theme.accentFill,
    borderColor: theme.accentGreen,
  },
  text: { color: theme.textMuted, fontSize: 14, flex: 1, lineHeight: 20 },
  link: { color: theme.text, fontWeight: '700' },
});

export default TermsCheckbox;
