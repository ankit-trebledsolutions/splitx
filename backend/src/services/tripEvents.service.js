const env = require('../config/env');
const integrations = require('../integrations/store');
const WebSearchCache = require('../models/WebSearchCache');
const ai = require('./ai.service');

/**
 * Events in a trip's city while the group is there (concerts, live music,
 * festivals, shows, parties), for Tell Daizo's suggestions (Rishi's brief,
 * 11 Dec, section 3). One OpenAI call with its web search tool, limited to
 * the city and the trip dates, then checked here:
 *   - every event needs a link to a page the search really read (a link the
 *     model made up is dropped),
 *   - every event must start inside the trip dates.
 * What is found is kept 6 hours per city and date range (WebSearchCache), so
 * the next person asking about the same trip costs nothing.
 */

const TIMEOUT_MS = 60 * 1000;
const CACHE_MS = 6 * 60 * 60 * 1000;
const MAX_EVENTS = 12;
const CATEGORIES = ['concert', 'live_music', 'party', 'nightlife', 'festival', 'show', 'sports', 'market', 'other'];
const DEFAULT_MODEL = 'gpt-6.1-terra';

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock tripEvents.service outside.respond');
};

// Every call that leaves the server goes through here, so tests replace it.
const outside = {
  respond: env.nodeEnv === 'test' ? refuseInTests : (body) => ai.respondOnce(body, { timeoutMs: TIMEOUT_MS }),
};

class EventsError extends Error {
  constructor(kind) {
    super(`Event search failed (${kind})`);
    this.kind = kind;
  }
}

const SCHEMA = {
  type: 'object',
  properties: {
    events: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'The event as it is billed, max 80 characters' },
          category: { type: 'string', enum: CATEGORIES },
          start: { type: 'string', description: 'Local start, "YYYY-MM-DDTHH:mm"; "YYYY-MM-DD" when no time is given' },
          venue: { type: 'string', description: 'Venue name, or empty string' },
          area: { type: 'string', description: 'Area or town of the venue, or empty string' },
          url: { type: 'string', description: 'The page this event is listed on, from the search results' },
          imageUrl: { type: 'string', description: "The event's image on that page, or empty string" },
        },
        required: ['title', 'category', 'start', 'venue', 'area', 'url', 'imageUrl'],
        additionalProperties: false,
      },
    },
  },
  required: ['events'],
  additionalProperties: false,
};

const INSTRUCTIONS = [
  'Search the web for public events a group of travellers could go to in the city named, between the two dates named (both included): concerts, live music, DJ nights and parties, festivals, shows and performances, sports matches, night markets.',
  'Answer only with the JSON the format asks for, at most 12 events, soonest first.',
  'Rules:',
  '- Only events you found on a web page in your search, each with the address of that page in `url`. Never make up an event, a date or a link.',
  '- Only events that take place in or near that city and start between the two dates. Leave out anything you are not sure is on during those dates, and anything that has been cancelled.',
  '- `start` is the local date and time the event starts ("2026-12-18T22:00"), or just the date when no time is given.',
  '- No events found: an empty list. That is a fine answer.',
].join('\n');

const keyOf = (city, from, to) => `events|${String(city).trim().toLowerCase().replace(/\s+/g, ' ')}|${from}|${to}`;

const hostOf = (value) => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
};

const LOCAL_START = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/;

/**
 * Pure: the model's events, kept only when their link is to a site the search
 * read and they start between `from` and `to` ("YYYY-MM-DD", both included).
 */
const checkEvents = (data, { sources = [], from, to }) => {
  const hosts = new Set(sources.map(hostOf).filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(data?.events) ? data.events : []) {
    const title = String(raw?.title ?? '').trim().slice(0, 80);
    const host = hostOf(raw?.url);
    const match = LOCAL_START.exec(String(raw?.start ?? '').trim());
    if (!title || !host || !match) continue;
    // A link to a page the search did not read could be made up.
    if (!hosts.has(host)) continue;
    const date = match[1];
    if (date < from || date > to) continue;
    const time = match[2] ? `${match[2]}:${match[3]}` : '';
    const key = `${title.toLowerCase()}|${date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const imageHost = hostOf(raw?.imageUrl);
    out.push({
      title,
      category: CATEGORIES.includes(raw?.category) ? raw.category : 'other',
      date,
      time,
      venue: String(raw?.venue ?? '').trim().slice(0, 80),
      area: String(raw?.area ?? '').trim().slice(0, 80),
      url: String(raw.url).trim(),
      // Only an image on the event's own site.
      imageUrl: imageHost && imageHost === host && raw.imageUrl.startsWith('https://') ? String(raw.imageUrl).trim() : null,
    });
    if (out.length >= MAX_EVENTS) break;
  }
  return out;
};

const requestFor = ({ model, city, countryCode, from, to }) => ({
  model,
  instructions: INSTRUCTIONS,
  input: `City: ${city}\nFrom: ${from}\nTo: ${to}`,
  tools: [
    {
      type: 'web_search',
      ...(countryCode ? { user_location: { type: 'approximate', country: countryCode.toUpperCase() } } : {}),
    },
  ],
  // The pages the search read, to check each event's link against.
  include: ['web_search_call.action.sources'],
  reasoning: { effort: 'low' },
  text: { verbosity: 'low', format: { type: 'json_schema', name: 'trip_events', strict: true, schema: SCHEMA } },
  max_output_tokens: 8000,
  store: false,
});

/**
 * Events in `city` between `from` and `to`. Resolves to { events, cached }.
 * Throws EventsError when OpenAI could not be asked (not set up, failed).
 */
const findEvents = async ({ city, countryCode = '', from, to }) => {
  const key = keyOf(city, from, to);
  const hit = await WebSearchCache.findOne({ key, expiresAt: { $gt: new Date() } }).lean();
  if (hit) return { events: hit.results, cached: true };

  const openai = integrations.openai();
  if (!openai.apiKey) throw new EventsError('NOT_CONFIGURED');
  if (ai.isBreakerOpen()) throw new EventsError('UNAVAILABLE');

  const model = openai.assistantModel || DEFAULT_MODEL;
  let result;
  try {
    result = await outside.respond(requestFor({ model, city, countryCode, from, to }));
  } catch (err) {
    if (!(err instanceof ai.AiError)) throw err;
    console.error(`[events] web search failed (${err.kind})`);
    throw new EventsError(err.kind);
  }
  const events = checkEvents(result.data, { sources: result.sources ?? [], from, to });
  console.log(`[events] ${events.length} event(s) for ${city} ${from}..${to} (${(result.sources ?? []).length} pages read)`);
  await WebSearchCache.updateOne(
    { key },
    { $set: { results: events, expiresAt: new Date(Date.now() + CACHE_MS) } },
    { upsert: true }
  ).catch((err) => console.error('[events] not cached:', err.message));
  return { events, cached: false };
};

module.exports = { outside, findEvents, checkEvents, requestFor, EventsError, CATEGORIES, CACHE_MS };
