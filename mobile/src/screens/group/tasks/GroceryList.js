import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, SectionList, TouchableOpacity, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { SectionLabel, TaskRow, firstNameOf, sameUser, tasksLook } from '../../../components/tasksUi';
import { GROCERY_SECTIONS } from '../../../utils/taskLists';
import { formatTime } from '../../../utils/format';
import { useStyles, useTheme } from '../../../theme';
import { currencySymbol } from '../../../utils/currency';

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

const UNIT = '(?:kg|kgs|g|gm|gms|grams?|l|ltr|litres?|liters?|ml|dz|dozen|pcs?|pieces?|packs?|packets?|pkt|bottles?|box|boxes)';
const AMOUNT = `\\d+(?:[.,]\\d+)?`;
const LEADING = new RegExp(`^(${AMOUNT}\\s*${UNIT}?)\\s+(.+)$`, 'i');
const TRAILING = new RegExp(`^(.+?)\\s+(${AMOUNT}\\s*${UNIT})$`, 'i');

// "2 kg onions" -> { title: 'Onions', quantity: '2 kg' }; "milk" -> { title: 'Milk', quantity: '' }
export const parseItem = (text) => {
  const clean = String(text ?? '').trim().replace(/\s+/g, ' ');
  const leading = LEADING.exec(clean);
  const trailing = leading ? null : TRAILING.exec(clean);
  const name = leading ? leading[2] : trailing ? trailing[1] : clean;
  const quantity = leading ? leading[1] : trailing ? trailing[2] : '';
  return { title: name ? name[0].toUpperCase() + name.slice(1) : '', quantity: quantity.trim() };
};

/**
 * A shared shopping list, grouped by aisle. Each aisle says how many items
 * are left; a bought item moves down to "Bought", struck through, with who
 * ticked it. One field on top adds an item ("2 kg onions" fills the quantity too).
 * At the bottom: tell the group you are at the shop, or split the bill.
 */
const GroceryList = ({ tasks, currentUserId, onToggle, onOpenTask, onQuickAdd, onAtShop, onSplitBill }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const look = tasksLook(theme);
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);

  const sections = useMemo(() => {
    const known = new Set(GROCERY_SECTIONS.map((section) => section.key));
    const aisleOf = (task) => (known.has(task.section) ? task.section : 'other');
    const toBuy = tasks.filter((task) => task.status !== 'done');
    const aisles = GROCERY_SECTIONS.map((section) => {
      const data = toBuy.filter((task) => aisleOf(task) === section.key);
      return { key: section.key, title: section.label, right: `${data.length} left`, data };
    }).filter((section) => section.data.length);
    // Everything ticked, newest first, in one "Bought" section at the end.
    const stamp = (task) => new Date(task.completedAt ?? task.updatedAt ?? 0).getTime();
    const bought = tasks.filter((task) => task.status === 'done').sort((a, b) => stamp(b) - stamp(a));
    return bought.length
      ? [...aisles, { key: 'bought', title: 'Bought', right: `${bought.length}`, data: bought }]
      : aisles;
  }, [tasks]);

  const add = async () => {
    const { title, quantity } = parseItem(text);
    if (!title || adding) return;
    setAdding(true);
    try {
      await onQuickAdd?.({ title, quantity, section: guessAisle(title), dueAt: null });
      setText('');
    } catch {
      // Said by the screen that owns the list; the text stays to try again.
    } finally {
      setAdding(false);
    }
  };

  const renderItem = ({ item, index, section }) => {
    const done = item.status === 'done';
    let subtitle = null;
    if (done) {
      const who = item.completedBy ? (sameUser(item.completedBy, currentUserId) ? 'you' : firstNameOf(item.completedBy)) : null;
      const at = item.completedAt ? formatTime(item.completedAt) : null;
      subtitle = who ? `Ticked by ${who}${at ? ` · ${at}` : ''}` : null;
    } else if (item.notes) {
      subtitle = item.notes;
    } else if (item.createdBy && !sameUser(item.createdBy, currentUserId)) {
      subtitle = `Added by ${firstNameOf(item.createdBy)}`;
    }
    return (
      <TaskRow
        round
        title={item.title}
        subtitle={subtitle}
        done={done}
        last={index === section.data.length - 1}
        onToggle={() => onToggle?.(item)}
        onPress={() => onOpenTask?.(item)}
        right={
          item.quantity ? (
            <View style={styles.quantity}>
              <Text style={styles.quantityText} numberOfLines={1}>
                {item.quantity}
              </Text>
            </View>
          ) : null
        }
      />
    );
  };

  return (
    <View style={styles.fill}>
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
            <TouchableOpacity onPress={add} disabled={!text.trim() || adding} hitSlop={HIT} accessibilityLabel="Add to the list">
              <Ionicons name="add" size={24} color={text.trim() ? look.green : theme.text} />
            </TouchableOpacity>
            <TextInput
              style={styles.input}
              value={text}
              onChangeText={setText}
              placeholder={'Add item... “2 kg onions”'}
              placeholderTextColor={theme.textMuted}
              returnKeyType="done"
              onSubmitEditing={add}
              blurOnSubmit={false}
              maxLength={200}
            />
          </View>
        }
        renderSectionHeader={({ section }) => (
          <SectionLabel title={section.title} right={section.right} />
        )}
        ListEmptyComponent={<Text style={styles.empty}>The list is empty. Add what you need from the shop.</Text>}
      />

      <View style={styles.bottom}>
        <TouchableOpacity style={styles.shop} activeOpacity={0.85} onPress={onAtShop} accessibilityRole="button">
          <Ionicons name="bag-handle-outline" size={17} color={theme.text} />
          <Text style={styles.shopText} numberOfLines={1}>
            I&apos;m at the shop
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.split} activeOpacity={0.9} onPress={onSplitBill} accessibilityRole="button">
          <LinearGradient colors={theme.gradient} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.splitInner}>
            <Text style={styles.splitText} numberOfLines={1}>
              {currencySymbol()} Split the bill
            </Text>
          </LinearGradient>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const HIT = { top: 10, bottom: 10, left: 10, right: 10 };

const makeStyles = (theme) => {
  const look = tasksLook(theme);
  return StyleSheet.create({
    fill: { flex: 1 },
    list: { paddingHorizontal: 20, paddingBottom: 110 },
    empty: { color: theme.textMuted, fontSize: 14, textAlign: 'center', marginTop: 32 },

    addBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      height: 54,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: look.cardBorder,
      backgroundColor: look.card,
      paddingHorizontal: 16,
      marginTop: 12,
    },
    input: { flex: 1, height: 52, color: theme.text, fontSize: 16 },

    quantity: { backgroundColor: look.pill, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 5, maxWidth: 110 },
    quantityText: { color: theme.textSoft, fontSize: 14, fontWeight: '700' },

    bottom: { position: 'absolute', left: 20, right: 20, bottom: 14, flexDirection: 'row', gap: 12 },
    shop: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 58,
      borderRadius: 30,
      borderWidth: 1,
      borderColor: look.cardBorder,
      backgroundColor: look.card,
      paddingHorizontal: 12,
    },
    shopEmoji: { fontSize: 16 },
    shopText: { color: theme.text, fontSize: 16, fontWeight: '800', flexShrink: 1 },
    split: { flex: 1, borderRadius: 30 },
    splitInner: { height: 58, borderRadius: 30, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
    splitText: { color: '#04121C', fontSize: 16, fontWeight: '800' },
  });
};

export default GroceryList;
