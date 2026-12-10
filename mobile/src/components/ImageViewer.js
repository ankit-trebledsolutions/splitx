import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  Image,
  Modal,
  FlatList,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { dark, spacing } from '../theme';

/**
 * Full-screen photos with a close button, the sender and caption, a download
 * button and — when `onDelete` is given — a delete button. Used by the gallery,
 * by photos sent in the chat, receipts and reports.
 *
 * One photo:   image = { uri, title, caption } or null (closed).
 * Swipeable:   images = [{ key, uri, title, caption }, ...] in order, oldest
 *              first, and index = the one to open on (null = closed). Swiping
 *              left shows the next one, right the one before, as in WhatsApp;
 *              onIndexChange(i) says which is on screen, so the buttons act on
 *              that one. On iPhone a photo can also be pinched to zoom.
 */
const ImageViewer = ({ image, images, index = null, onIndexChange, onClose, onSave, saving = false, onDelete }) => {
  const list = images ?? (image ? [image] : []);
  const open = images ? index !== null && index >= 0 && list.length > 0 : Boolean(image);
  const startAt = images ? Math.min(Math.max(index ?? 0, 0), Math.max(list.length - 1, 0)) : 0;

  const { width, height } = useWindowDimensions();
  const [current, setCurrent] = useState(startAt);
  // Each opening starts on the photo that was tapped (the list itself is only
  // mounted while open, so it starts there too).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setCurrent(startAt);
  }

  const onScrollEnd = useCallback(
    (event) => {
      const next = Math.round(event.nativeEvent.contentOffset.x / Math.max(width, 1));
      if (next === current || next < 0 || next >= list.length) return;
      setCurrent(next);
      onIndexChange?.(next);
    },
    [current, list.length, onIndexChange, width]
  );

  const shown = list[Math.min(current, list.length - 1)];

  const renderPage = ({ item }) =>
    Platform.OS === 'ios' ? (
      <ScrollView
        style={{ width, height }}
        contentContainerStyle={styles.zoomBox}
        maximumZoomScale={3}
        minimumZoomScale={1}
        centerContent
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
      >
        <Image source={{ uri: item.uri }} style={{ width, height }} resizeMode="contain" />
      </ScrollView>
    ) : (
      <View style={{ width, height }}>
        <Image source={{ uri: item.uri }} style={{ width, height }} resizeMode="contain" />
      </View>
    );

  return (
    <Modal visible={open} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      {open && shown ? (
        <View style={styles.viewer}>
          <FlatList
            data={list}
            keyExtractor={(item, i) => String(item.key ?? item.uri ?? i)}
            renderItem={renderPage}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={startAt}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            onMomentumScrollEnd={onScrollEnd}
            initialNumToRender={1}
            maxToRenderPerBatch={2}
            windowSize={3}
          />

          <View style={styles.bar}>
            <TouchableOpacity style={styles.button} activeOpacity={0.8} onPress={onClose}>
              <Ionicons name="close" size={20} color={dark.text} />
            </TouchableOpacity>
            <View style={styles.title}>
              <Text style={styles.name} numberOfLines={1}>
                {shown.title}
              </Text>
              {shown.caption ? (
                <Text style={styles.caption} numberOfLines={2}>
                  {shown.caption}
                </Text>
              ) : null}
            </View>
            {onSave && (
              <TouchableOpacity style={styles.button} activeOpacity={0.8} disabled={saving} onPress={onSave}>
                {saving ? (
                  <ActivityIndicator size="small" color={dark.text} />
                ) : (
                  <Ionicons name="download-outline" size={19} color={dark.text} />
                )}
              </TouchableOpacity>
            )}
            {onDelete && (
              <TouchableOpacity style={styles.button} activeOpacity={0.8} onPress={onDelete}>
                <Ionicons name="trash-outline" size={18} color="#F87171" />
              </TouchableOpacity>
            )}
          </View>

          {list.length > 1 ? (
            <View style={styles.counter} pointerEvents="none">
              <Text style={styles.counterText}>
                {current + 1} / {list.length}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </Modal>
  );
};

const styles = StyleSheet.create({
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.96)' },
  zoomBox: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 4,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xl + spacing.md,
    paddingBottom: spacing.md,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  button: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1 },
  name: { color: dark.text, fontSize: 15, fontWeight: '700' },
  caption: { color: dark.textMuted, fontSize: 12, marginTop: 2 },
  counter: {
    position: 'absolute',
    bottom: spacing.xl + spacing.md,
    alignSelf: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  counterText: { color: dark.text, fontSize: 13, fontWeight: '700' },
});

export default ImageViewer;
