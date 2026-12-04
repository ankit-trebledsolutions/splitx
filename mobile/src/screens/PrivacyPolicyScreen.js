import React from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import DarkScreen from '../components/DarkScreen';
import { LEGAL_DOCS, LEGAL_UPDATED } from '../data/legal';
import { radius, spacing, useStyles, useTheme } from '../theme';

// Shows one of the two legal documents in data/legal.js. The route decides
// which: "TermsOfService" opens the terms, "PrivacyPolicy" the privacy policy;
// `route.params.doc` ('terms' | 'privacy') overrides that.
const docFor = (route) => {
  const asked = route?.params?.doc;
  if (asked && LEGAL_DOCS[asked]) return LEGAL_DOCS[asked];
  return route?.name === 'TermsOfService' ? LEGAL_DOCS.terms : LEGAL_DOCS.privacy;
};

const PrivacyPolicyScreen = ({ navigation, route }) => {
  const theme = useTheme();
  const doc = docFor(route);
  const styles = useStyles(makeStyles);
  return (
    <DarkScreen>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={navigation.goBack}
          activeOpacity={0.7}
        >
          <Ionicons name="chevron-back" size={18} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{doc.title}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.updated}>Last updated: {LEGAL_UPDATED}</Text>
        <Text style={styles.intro}>{doc.intro}</Text>

        {doc.sections.map((section) => (
          <View key={section.title}>
            <Text style={styles.sectionTitle}>{section.title}</Text>
            <View style={styles.sectionCard}>
              <Text style={styles.sectionBody}>{section.body}</Text>
            </View>
          </View>
        ))}
      </ScrollView>
    </DarkScreen>
  );
};

const makeStyles = (theme) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    color: theme.text,
    fontSize: 20,
    fontWeight: '800',
    marginLeft: spacing.md,
  },
  updated: {
    color: theme.accentGreen,
    fontSize: 11,
    fontWeight: '700',
    marginTop: spacing.sm,
  },

  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  intro: {
    color: theme.textMuted,
    fontSize: 13,
    lineHeight: 20,
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  sectionTitle: {
    color: theme.text,
    fontSize: 14,
    fontWeight: '700',
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  sectionCard: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  sectionBody: { color: theme.textMuted, fontSize: 13, lineHeight: 20 },
});

export default PrivacyPolicyScreen;
