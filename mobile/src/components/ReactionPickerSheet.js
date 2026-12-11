import React from 'react';
import { View, Modal, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import EmojiPanel from './EmojiPanel';
import { useStyles } from '../theme';

/**
 * Any emoji as a reaction: the "+" at the end of the long-press sheet's
 * reaction row opens the chat's emoji panel (no GIFs, no delete key).
 */
const ReactionPickerSheet = ({ visible, onPick, onClose }) => {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom }]}>
          <EmojiPanel
            emojiOnly
            height={340}
            onPick={(emoji) => {
              onClose();
              onPick?.(emoji);
            }}
          />
        </View>
      </View>
    </Modal>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
    sheet: { backgroundColor: theme.composer, borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: 'hidden' },
  });

export default ReactionPickerSheet;
