import React, { useEffect, useState } from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { radius, spacing, useStyles, useTheme } from '../theme';
import { absoluteUrl } from '../utils/attachments';
import { fetchLinkPreview } from '../api/chat.api';
import { openLink } from './LinkedText';

// A new message's card is added by the server a moment after it is sent (it
// arrives as message:updated). Only messages older than this, sent before
// cards existed, ask for one themselves.
const SERVER_ADDS_WITHIN_MS = 20000;

/**
 * The card under a chat message with a link: the page's picture, title,
 * description and site name. YouTube shows the video's thumbnail with a play
 * mark. Tapping opens the link; holding it is the same as holding the link.
 *
 * `link` is the message's first web link ({ text, href }, utils/links).
 */
const LinkPreviewCard = ({ message, link, mine, onLongPress }) => {
  const theme = useTheme();
  const styles = useStyles(makeStyles);
  const { width: screen } = useWindowDimensions();
  const saved = message.linkPreview;
  const savedCard = saved && (saved.title || saved.image) ? saved : null;
  const age = Date.now() - new Date(message.createdAt ?? Date.now()).getTime();
  const shouldAsk = !saved && !message.pending && age > SERVER_ADDS_WITHIN_MS;
  const [asked, setAsked] = useState(null);

  useEffect(() => {
    if (!shouldAsk) return undefined;
    let live = true;
    fetchLinkPreview(link.href).then((card) => live && setAsked(card));
    return () => {
      live = false;
    };
  }, [shouldAsk, link.href]);

  const card = savedCard ?? asked;
  if (!card) return null;

  const width = Math.min(260, Math.round(screen * 0.62));
  const uri = card.image ? absoluteUrl(card.image) : null;
  const ratio = card.imageWidth && card.imageHeight ? card.imageWidth / card.imageHeight : 0;
  const youtube = card.kind === 'youtube';
  // Wide pictures run across the top; small or tall ones sit beside the words.
  const big = Boolean(uri) && (youtube || (ratio >= 1.3 && card.imageWidth >= 200));
  const ink = mine ? '#04241A' : theme.text;
  const soft = mine ? 'rgba(4,36,26,0.72)' : theme.textMuted;

  return (
    <TouchableOpacity
      style={[styles.card, mine ? styles.cardMine : styles.cardTheirs, { width }]}
      activeOpacity={0.8}
      delayLongPress={300}
      onPress={() => openLink(link.href)}
      onLongPress={() => onLongPress?.(link)}
      accessibilityRole="link"
      accessibilityLabel={card.title || link.text}
    >
      {big && (
        <View>
          <Image
            source={{ uri }}
            style={{ width, height: Math.round(width / Math.min(2, Math.max(1.3, ratio || 16 / 9))) }}
            resizeMode="cover"
          />
          {youtube && (
            <View style={styles.playWrap} pointerEvents="none">
              <View style={styles.play}>
                <Ionicons name="play" size={22} color="#FFFFFF" />
              </View>
            </View>
          )}
        </View>
      )}
      <View style={styles.body}>
        {!big && uri ? <Image source={{ uri }} style={styles.thumb} resizeMode="cover" /> : null}
        <View style={styles.words}>
          {card.title ? (
            <Text style={[styles.title, { color: ink }]} numberOfLines={2}>
              {card.title}
            </Text>
          ) : null}
          {card.description ? (
            <Text style={[styles.description, { color: soft }]} numberOfLines={2}>
              {card.description}
            </Text>
          ) : null}
          <Text style={[styles.site, { color: soft }]} numberOfLines={1}>
            {card.siteName || link.text}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
};

const makeStyles = (theme) =>
  StyleSheet.create({
    card: { marginTop: spacing.sm, borderRadius: radius.md, overflow: 'hidden' },
    cardMine: { backgroundColor: 'rgba(4,36,26,0.10)' },
    cardTheirs: { backgroundColor: theme.overlay },
    body: { flexDirection: 'row', gap: spacing.sm, padding: spacing.sm },
    thumb: { width: 56, height: 56, borderRadius: radius.sm },
    words: { flex: 1, gap: 2 },
    title: { fontSize: 13, fontWeight: '700', lineHeight: 18 },
    description: { fontSize: 12, lineHeight: 16 },
    site: { fontSize: 11, marginTop: 2 },
    playWrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
    play: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: 'rgba(0,0,0,0.6)',
      alignItems: 'center',
      justifyContent: 'center',
      paddingLeft: 3,
    },
  });

export default LinkPreviewCard;
