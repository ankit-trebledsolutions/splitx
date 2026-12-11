import client from './client';

export const fetchMessages = async (groupId, params = {}) => {
  const { data } = await client.get(`/groups/${groupId}/messages`, { params });
  return data.data.messages;
};

// `replyTo` is the id of the message being answered, if any.
export const sendMessage = async (groupId, text, replyTo) => {
  const { data } = await client.post(`/groups/${groupId}/messages`, {
    text,
    ...(replyTo ? { replyTo } : {}),
  });
  return data.data.message;
};

/**
 * Multipart upload of a photo, voice note or document into the chat. `file` is
 * { uri, name, type }; `durationMs` is sent for voice notes so the bubble can
 * show their length without downloading the audio.
 */
export const sendAttachment = async (groupId, file, { text, durationMs, replyTo } = {}) => {
  const form = new FormData();
  form.append('file', { uri: file.uri, name: file.name, type: file.type });
  if (text) form.append('text', text);
  if (durationMs) form.append('durationMs', String(Math.round(durationMs)));
  if (replyTo) form.append('replyTo', replyTo);

  const { data } = await client.post(`/groups/${groupId}/messages/upload`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000,
  });
  return data.data.message;
};

// "Delete for everyone". Resolves to the message as it now stands: an empty
// placeholder with `deletedAt` set.
export const deleteMessage = async (groupId, messageId) => {
  const { data } = await client.delete(`/groups/${groupId}/messages/${messageId}`);
  return data.data.message;
};

// My emoji on a message (one per person; a new one replaces mine), or none.
// Resolves to the message as it now stands.
export const reactToMessage = async (groupId, messageId, emoji) => {
  const url = `/groups/${groupId}/messages/${messageId}/reaction`;
  const { data } = emoji ? await client.put(url, { emoji }) : await client.delete(url);
  return data.data.message;
};

// Message info, for my own messages: { receipt, read: [{ user, at }],
// delivered: [{ user, at }], waiting: [{ user }], recorded }.
export const fetchMessageInfo = async (groupId, messageId) => {
  const { data } = await client.get(`/groups/${groupId}/messages/${messageId}/info`);
  return data.data;
};

// The card for a link: { url, kind, title, description, siteName, image,
// imageWidth, imageHeight }, or null. Asked once per link while the app runs.
const previews = new Map();
export const fetchLinkPreview = (url) => {
  if (!previews.has(url)) {
    const asking = client
      .get('/links/preview', { params: { url } })
      .then(({ data }) => data.data.preview ?? null)
      .catch(() => {
        // Not kept: a dropped connection should not hide the card for good.
        previews.delete(url);
        return null;
      });
    previews.set(url, asking);
    if (previews.size > 300) previews.delete(previews.keys().next().value);
  }
  return previews.get(url);
};
