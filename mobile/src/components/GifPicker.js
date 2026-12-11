import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, FlatList, Image, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { fetchGifs, gifsEnabled } from '../utils/gif';

/**
 * The GIF half of the chat's emoji picker: trending GIFs, or results for what
 * is typed in the search box. Tapping one sends it straight away (WhatsApp).
 *
 * props: onPick(gif), onSearchFocus(focused)
 */
const COLUMNS = 2;

const GifPicker = ({ onPick, onSearchFocus }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const [query, setQuery] = useState('');
  const [gifs, setGifs] = useState([]);
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [loadingMore, setLoadingMore] = useState(false);
  const [width, setWidth] = useState(0);
  const controller = useRef(null);
  const reachedEnd = useRef(false);

  const load = useCallback(async (text, offset = 0) => {
    controller.current?.abort?.();
    const abort = new AbortController();
    controller.current = abort;
    if (offset === 0) setStatus('loading');
    else setLoadingMore(true);
    try {
      const page = await fetchGifs(text, { offset, signal: abort.signal });
      if (abort.signal.aborted) return;
      reachedEnd.current = page.length === 0;
      setGifs((old) => (offset === 0 ? page : [...old, ...page.filter((g) => !old.some((o) => o.id === g.id))]));
      setStatus('ready');
    } catch (err) {
      if (abort.signal.aborted) return;
      if (offset === 0) setStatus('error');
    } finally {
      if (!abort.signal.aborted) setLoadingMore(false);
    }
  }, []);

  // Trending at first; a search a moment after typing stops.
  useEffect(() => {
    if (!gifsEnabled()) return undefined;
    const timer = setTimeout(() => load(query, 0), query ? 350 : 0);
    return () => clearTimeout(timer);
  }, [query, load]);

  useEffect(() => () => controller.current?.abort?.(), []);

  if (!gifsEnabled()) {
    return (
      <View style={styles.center}>
        <Ionicons name="images-outline" size={26} color={theme.textMuted} />
        <Text style={styles.notice}>GIFs are coming soon.</Text>
      </View>
    );
  }

  const cell = width ? (width - spacing.sm * (COLUMNS + 1)) / COLUMNS : 0;

  return (
    <View style={styles.flex} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <View style={styles.searchRow}>
        <Ionicons name="search" size={16} color={theme.textMuted} />
        <TextInput
          style={styles.search}
          value={query}
          onChangeText={setQuery}
          placeholder="Search GIPHY"
          placeholderTextColor={theme.textMuted}
          returnKeyType="search"
          autoCorrect={false}
          onFocus={() => onSearchFocus?.(true)}
          onBlur={() => onSearchFocus?.(false)}
        />
        {query ? (
          <TouchableOpacity onPress={() => setQuery('')} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="close-circle" size={17} color={theme.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>

      {status === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accentGreen} />
        </View>
      ) : status === 'error' ? (
        <TouchableOpacity style={styles.center} onPress={() => load(query, 0)} activeOpacity={0.7}>
          <Text style={styles.notice}>Couldn't load GIFs. Tap to try again.</Text>
        </TouchableOpacity>
      ) : gifs.length === 0 ? (
        <View style={styles.center}>
          <Text style={styles.notice}>No GIFs for "{query.trim()}".</Text>
        </View>
      ) : (
        <FlatList
          data={gifs}
          numColumns={COLUMNS}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="always"
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.grid}
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (!loadingMore && !reachedEnd.current && gifs.length) load(query, gifs.length);
          }}
          ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.more} color={theme.accentGreen} /> : null}
          renderItem={({ item }) => (
            <TouchableOpacity activeOpacity={0.8} onPress={() => onPick?.(item)} accessibilityLabel={item.title || 'GIF'}>
              <Image
                source={{ uri: item.preview }}
                style={[styles.gif, { width: cell, height: Math.round(cell * 0.72) }]}
                resizeMode="cover"
              />
            </TouchableOpacity>
          )}
        />
      )}
      {/* GIPHY's attribution, required for the API key. */}
      <Text style={styles.powered}>Powered by GIPHY</Text>
    </View>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginHorizontal: spacing.sm,
      marginTop: spacing.sm,
      paddingHorizontal: spacing.md,
      height: 38,
      borderRadius: 19,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
    },
    search: { flex: 1, color: theme.text, fontSize: 15, padding: 0 },
    grid: { padding: spacing.sm, paddingBottom: spacing.lg },
    row: { gap: spacing.sm, marginBottom: spacing.sm },
    gif: { borderRadius: radius.sm ?? 8, backgroundColor: theme.raised },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.lg },
    notice: { color: theme.textMuted, fontSize: 13, textAlign: 'center' },
    more: { marginVertical: spacing.md },
    powered: { color: theme.textMuted, fontSize: 10, fontWeight: '700', textAlign: 'center', paddingVertical: 4, letterSpacing: 0.5 },
  });

export default GifPicker;
