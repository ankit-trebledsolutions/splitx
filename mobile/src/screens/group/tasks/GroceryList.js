import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, SectionList, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GROCERY_SECTIONS, sectionLabel } from '../../../utils/taskLists';
import { radius, spacing, useStyles, useTheme } from '../../../theme';

// A first guess at the aisle from the name, so a quick add lands in the right
// group without a second tap. Anything else goes under "Other".
const AISLE_WORDS = {
  vegetables: /onion|tomato|potato|carrot|spinach|palak|chilli|ginger|garlic|lemon|banana|apple|mango|fruit|veg|coriander|cucumber|capsicum|peas|cabbage/i,
  dairy: /milk|curd|dahi|paneer|butter|cheese|ghee|egg|yogurt|yoghurt|cream/i,
  staples: /rice|atta|flour|dal|daal|sugar|salt|oil|bread|pasta|noodle|masala|spice|tea|coffee|poha|rava|besan/i,
  snacks: /biscuit|chips|namkeen|chocolate|juice|cola|soda|snack|cookie|drink/i,
  household: /soap|dishwash|detergent|tissue|toilet|cleaner|shampoo|toothpaste|bag|foil|sponge|mop|phenyl/i,
};

export const guessAisle = (title) => {
  for (const [key, words] of Object.entries(AISLE_WORDS)) {
    if (words.test(title)) return key;
  }
  return 'other';
};

const firstName = (user) => String(user?.name ?? '').trim().split(/\s+/)[0] || 'someone';

/**
 * A shared shopping list: what is still to buy, grouped by aisle, then what
 * has been bought and who ticked it. The bar on top adds an item with its
 * quantity in one go.
 */
const GroceryList = ({ tasks, currentUserId, onToggle, onOpenTask, onQuickAdd }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [adding, setAdding] = useState(false);

  const sections = useMemo(() => {
    const open = tasks.filter((task) => task.status !== 'done');
    const bought = tasks.filter((task) => task.status === 'done');
    const known = new Set(GROCERY_SECTIONS.map((section) => section.key));
    const aisleOf = (task) => (known.has(task.section) ? task.section : 'other');

    const built = GROCERY_SECTIONS.map((section) => ({
      key: section.key,
      title: section.label,
      data: open.filter((task) => aisleOf(task) === section.key),
    })).filter((section) => section.data.length);
    if (bought.length) built.push({ key: 'bought', title: 'Bought', bought: true, data: bought });
    return built;
  }, [tasks]);

  const add = async () => {
    const title = name.trim();
    if (title.length < 1 || adding) return;
    setAdding(true);
    try {
      await onQuickAdd?.({ title, quantity: quantity.trim(), section: guessAisle(title), dueAt: null });
      setName('');
      setQuantity('');
    } finally {
      setAdding(false);
    }
  };

  const renderItem = ({ item, section }) => {
    const done = item.status === 'done';
    const by = done && item.completedBy ? item.completedBy : null;
    const byLabel = by ? (String(by._id) === String(currentUserId) ? 'Ticked by you' : `Ticked by ${firstName(by)}`) : null;
    return (
      <TouchableOpacity style={styles.row} activeOpacity={0.85} onPress={() => onOpenTask?.(item)}>
        <TouchableOpacity
          style={[styles.tick, done && styles.tickDone]}
          onPress={() => onToggle?.(item)}
          hitSlop={styles.hitSlop}
          activeOpacity={0.7}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: done }}
          accessibilityLabel={item.title}
        >
          {done ? <Ionicons name="checkmark" size={16} color="#04241A" /> : null}
        </TouchableOpacity>
        <View style={styles.body}>
          <Text style={[styles.title, done && styles.titleDone]} numberOfLines={1}>
            {item.title}
          </Text>
          {byLabel ? <Text style={styles.meta}>{byLabel}</Text> : null}
          {!section.bought && item.notes ? (
            <Text style={styles.meta} numberOfLines={1}>
              {item.notes}
            </Text>
          ) : null}
        </View>
        {item.quantity ? <Text style={[styles.quantity, done && styles.quantityDone]}>{item.quantity}</Text> : null}
      </TouchableOpacity>
    );
  };

  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item._id}
      renderItem={renderItem}
      stickySectionHeadersEnabled={false}
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={styles.addBar}>
          <TextInput
            style={[styles.input, styles.nameInput]}
            value={name}
            onChangeText={setName}
            placeholder="Add an item"
            placeholderTextColor={theme.placeholder}
            returnKeyType="done"
            onSubmitEditing={add}
            maxLength={200}
          />
          <TextInput
            style={[styles.input, styles.quantityInput]}
            value={quantity}
            onChangeText={setQuantity}
            placeholder="Qty"
            placeholderTextColor={theme.placeholder}
            returnKeyType="done"
            onSubmitEditing={add}
            maxLength={60}
          />
          <TouchableOpacity
            style={[styles.addButton, (!name.trim() || adding) && styles.addButtonOff]}
            onPress={add}
            disabled={!name.trim() || adding}
            activeOpacity={0.8}
            accessibilityLabel="Add to the list"
          >
            <Ionicons name="add" size={22} color="#04121C" />
          </TouchableOpacity>
        </View>
      }
      renderSectionHeader={({ section }) => (
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{(section.bought ? section.title : sectionLabel(section.key)).toUpperCase()}</Text>
          <Text style={styles.sectionCount}>{section.data.length}</Text>
        </View>
      )}
      ListEmptyComponent={<Text style={styles.empty}>The list is empty. Add what you need from the shop.</Text>}
    />
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    hitSlop: { top: 10, bottom: 10, left: 10, right: 10 },
    list: { paddingHorizontal: spacing.md, paddingBottom: 110 },
    empty: { color: theme.textMuted, fontSize: 13, textAlign: 'center', marginTop: spacing.xl },

    addBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
    input: {
      height: 46,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      color: theme.text,
      paddingHorizontal: spacing.md,
      fontSize: 14,
    },
    nameInput: { flex: 1 },
    quantityInput: { width: 76 },
    addButton: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: theme.accentFill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    addButtonOff: { opacity: 0.4 },

    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: spacing.lg,
      marginBottom: spacing.sm,
    },
    sectionTitle: { color: theme.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
    sectionCount: { color: theme.textMuted, fontSize: 11, fontWeight: '700' },

    row: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.lg,
      paddingVertical: spacing.sm + 4,
      paddingHorizontal: spacing.md,
      marginBottom: spacing.sm,
    },
    tick: {
      width: 30,
      height: 30,
      borderRadius: 15,
      borderWidth: 2,
      borderColor: theme.textMuted,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: spacing.md,
    },
    tickDone: { backgroundColor: theme.accentFill, borderColor: theme.accentFill },
    body: { flex: 1 },
    title: { color: theme.text, fontSize: 15, fontWeight: '600' },
    titleDone: { color: theme.textMuted, textDecorationLine: 'line-through' },
    meta: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
    quantity: { color: theme.textSoft, fontSize: 13, fontWeight: '700', marginLeft: spacing.sm },
    quantityDone: { color: theme.textMuted },
  });

export default GroceryList;
