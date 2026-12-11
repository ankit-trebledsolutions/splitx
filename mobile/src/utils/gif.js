import { GIPHY_API_KEY, GIPHY_RATING } from '../config/giphy';

/**
 * GIFs travel as an ordinary text message holding the GIPHY link, with the
 * size after a # (never sent to GIPHY):
 *   https://media.giphy.com/media/<id>/200w_d.gif#w=200&h=150
 * This build draws that message as the moving GIF; older builds and the
 * notifications show the link, which still opens the GIF.
 */

const GIF_MESSAGE = /^https:\/\/media\d?\.giphy\.com\/media\/([A-Za-z0-9]+)\/([\w.-]+\.gif)(?:#w=(\d+)&h=(\d+))?$/;

// { uri, width, height } when the message is a GIF, otherwise null.
export const parseGifMessage = (text) => {
  const match = typeof text === 'string' ? text.trim().match(GIF_MESSAGE) : null;
  if (!match) return null;
  const [, id, file, w, h] = match;
  return {
    uri: `https://media.giphy.com/media/${id}/${file}`,
    width: w ? Number(w) : 200,
    height: h ? Number(h) : 200,
  };
};

// What a GIF result from the picker is sent as.
// 200w_d is GIPHY's 200px-wide downsampled GIF: about 100 KB instead of 2 MB.
export const gifMessageText = (gif) => `https://media.giphy.com/media/${gif.id}/200w_d.gif#w=${gif.width}&h=${gif.height}`;

export const gifsEnabled = () => Boolean(GIPHY_API_KEY);

const toGif = (item) => {
  const sent = item.images?.fixed_width;
  const preview = item.images?.fixed_width_downsampled ?? item.images?.fixed_width_small ?? sent;
  if (!item.id || !sent?.url) return null;
  return {
    id: item.id,
    title: item.title ?? '',
    width: Number(sent.width) || 200,
    height: Number(sent.height) || 200,
    preview: preview.url,
    previewWidth: Number(preview.width) || 100,
    previewHeight: Number(preview.height) || 100,
  };
};

// Trending GIFs when `query` is empty, search results otherwise.
export const fetchGifs = async (query, { offset = 0, limit = 24, signal } = {}) => {
  const q = query.trim();
  const params = new URLSearchParams({
    api_key: GIPHY_API_KEY,
    limit: String(limit),
    offset: String(offset),
    rating: GIPHY_RATING,
    bundle: 'messaging_non_clips',
  });
  if (q) params.set('q', q);
  const url = `https://api.giphy.com/v1/gifs/${q ? 'search' : 'trending'}?${params}`;
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`GIPHY ${response.status}`);
  const body = await response.json();
  return (body.data ?? []).map(toGif).filter(Boolean);
};
