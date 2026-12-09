const env = require('../config/env');
const integrations = require('../integrations/store');
const { audioCostUsd } = require('../utils/openaiPrices');

/**
 * Speech to text for Tell Daizo, with OpenAI (POST /audio/transcriptions),
 * on the same key as the trip planner. The recording is only ever in memory:
 * it is sent to OpenAI and dropped, never written to disk or storage (spec
 * rule 3).
 *
 * Model: gpt-transcribe by default (admin panel, OpenAI card). Rishi's spec
 * named gpt-4o-mini-transcribe, which OpenAI shuts down on 26 Feb 2027 and
 * names gpt-transcribe as its replacement; gpt-transcribe also says which
 * language it heard.
 */

const TIMEOUT_MS = 15 * 1000;
// Spec rule 6: a command is at most 30 seconds.
const MAX_SECONDS = 30;
const DEFAULT_MODEL = 'gpt-transcribe';
// The names hint: enough for a big group, short enough to stay a hint.
const MAX_NAMES = 60;
const MAX_PROMPT = 600;

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock speech.service outside.post');
};

// Every call that leaves the server goes through here, so tests replace it.
const outside = {
  post:
    env.nodeEnv === 'test'
      ? refuseInTests
      : async (form, { apiKey, baseUrl }) => {
          const res = await fetch(`${baseUrl}/audio/transcriptions`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}` },
            body: form,
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          const body = await res.json().catch(() => null);
          return { status: res.status, body };
        },
};

const config = () => {
  const openai = integrations.openai();
  return { apiKey: openai.apiKey, baseUrl: openai.baseUrl, model: openai.transcribeModel || DEFAULT_MODEL };
};
const isConfigured = () => Boolean(config().apiKey);

class SpeechError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // TOO_LONG, UNAVAILABLE, EMPTY, BAD_AUDIO
  }
}

/**
 * How long an MP4/M4A recording is, read from its "mvhd" box, in seconds.
 * iPhones, the Apple Watch and most Android phones record m4a. Null when the
 * file is something else (webm) or the box cannot be read.
 */
const mp4Seconds = (buffer) => {
  if (!Buffer.isBuffer(buffer)) return null;
  const at = buffer.indexOf('mvhd');
  if (at < 4 || at + 32 > buffer.length) return null;
  const version = buffer[at + 4];
  try {
    if (version === 1) {
      const timescale = buffer.readUInt32BE(at + 4 + 4 + 16);
      const duration = Number(buffer.readBigUInt64BE(at + 4 + 4 + 20));
      return timescale ? duration / timescale : null;
    }
    const timescale = buffer.readUInt32BE(at + 4 + 4 + 8);
    const duration = buffer.readUInt32BE(at + 4 + 4 + 12);
    return timescale ? duration / timescale : null;
  } catch {
    return null;
  }
};

// "Aman Gupta, Priya Shah, Rishi": the names people may say, so they are
// spelled the way the group has them. Nothing else, so it does not push the
// transcript towards one language.
const promptOf = (names = []) => {
  const unique = [...new Set(names.map((name) => String(name ?? '').trim()).filter(Boolean))].slice(0, MAX_NAMES);
  return unique.join(', ').slice(0, MAX_PROMPT);
};

/**
 * Turns a recording into text. `names`: the group's members, or the person's
 * own name for "Just me". Resolves to { transcript, language, seconds,
 * costUsd, model }. Throws SpeechError: TOO_LONG for over 30 seconds,
 * BAD_AUDIO for a file OpenAI cannot read, UNAVAILABLE when OpenAI cannot be
 * used, EMPTY when nothing was understood.
 */
const transcribe = async ({ buffer, mimetype, filename, names }) => {
  const settings = config();
  if (!settings.apiKey) throw new SpeechError('UNAVAILABLE', 'Speech to text is not set up');

  const known = mp4Seconds(buffer);
  if (known !== null && known > MAX_SECONDS + 0.5) throw new SpeechError('TOO_LONG', 'Recordings can be 30 seconds at most');

  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimetype || 'audio/mp4' }), filename || 'command.m4a');
  form.append('model', settings.model);
  form.append('response_format', 'json');
  const prompt = promptOf(names);
  if (prompt) form.append('prompt', prompt);
  // No language: OpenAI works it out, so English, Hindi and Hinglish all work.

  let answer;
  try {
    answer = await outside.post(form, settings);
  } catch (err) {
    console.error('[speech] OpenAI could not be reached:', err.message);
    throw new SpeechError('UNAVAILABLE', 'Speech to text is not reachable right now');
  }

  const { status, body } = answer;
  if (status !== 200) {
    const message = String(body?.error?.message ?? '');
    console.error(`[speech] OpenAI answered ${status} (${body?.error?.code ?? 'no code'}):`, message.slice(0, 200));
    if (/duration|too long|longer than/i.test(message)) throw new SpeechError('TOO_LONG', 'Recordings can be 30 seconds at most');
    if (status === 400 || status === 415 || status === 422) {
      throw new SpeechError('BAD_AUDIO', 'That recording could not be read');
    }
    throw new SpeechError('UNAVAILABLE', 'Speech to text is not available right now');
  }

  const transcript = String(body?.text ?? '').trim();
  const reported = Number(body?.usage?.seconds ?? body?.duration);
  const seconds = known ?? (Number.isFinite(reported) && reported > 0 ? reported : null);
  if (!transcript) throw new SpeechError('EMPTY', "I didn't catch that");
  const language = Array.isArray(body?.languages) && body.languages[0]?.code ? String(body.languages[0].code) : null;
  return {
    transcript,
    language,
    seconds,
    costUsd: audioCostUsd(settings.model, seconds),
    model: settings.model,
  };
};

module.exports = { outside, isConfigured, transcribe, mp4Seconds, promptOf, SpeechError, MAX_SECONDS };
