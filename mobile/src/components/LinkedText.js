import React, { useMemo } from 'react';
import { Text, Linking } from 'react-native';
import AppAlert from './AppAlert';
import { splitLinks } from '../utils/links';

/**
 * Opens a web link, email address or phone number from a chat message. Web
 * links go to whatever the phone opens them with: the YouTube or Instagram
 * app when it is installed and claims the link, the browser otherwise.
 */
export const openLink = async (href) => {
  try {
    await Linking.openURL(href);
  } catch {
    AppAlert.alert('Could not open this', href.replace(/^(mailto|tel):/, ''));
  }
};

/**
 * Chat text with its links, email addresses and phone numbers underlined and
 * tappable. Holding one calls `onLinkLongPress(part)` ({ kind, text, href })
 * instead of the message's own long press, so its sheet can offer Copy link.
 * Text without any of those is drawn as plain text.
 */
const LinkedText = ({ text, style, linkStyle, onLinkLongPress }) => {
  const parts = useMemo(() => splitLinks(text), [text]);
  if (!parts.some((part) => part.kind !== 'text')) return <Text style={style}>{text}</Text>;
  return (
    <Text style={style}>
      {parts.map((part, i) =>
        part.kind === 'text' ? (
          part.text
        ) : (
          <Text
            // eslint-disable-next-line react/no-array-index-key
            key={i}
            style={linkStyle}
            onPress={() => openLink(part.href)}
            onLongPress={onLinkLongPress ? () => onLinkLongPress(part) : undefined}
            accessibilityRole="link"
          >
            {part.text}
          </Text>
        )
      )}
    </Text>
  );
};

export default LinkedText;
