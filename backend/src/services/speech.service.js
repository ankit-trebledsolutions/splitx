const env = require('../config/env');
const integrations = require('../integrations/store');

/**
 * Speech to text for Tell Daizo, with Sarvam AI (POST /speech-to-text). The
 * recording is only ever in memory: it is sent to Sarvam and dropped, never
 * written to disk or storage (spec rule 3).
 */

const SARVAM_URL = 'https://api.sarvam.ai/speech-to-text';
const TIMEOUT_MS = 15 * 1000;
// Sarvam's quick endpoint takes up to 30 seconds (spec rule 6 is the same).
const MAX_SECONDS = 30;
// Rs 0.49 a minute (Sarvam's pay-as-you-go price, Dec 2026), for the cost log.
const INR_PER_SECOND = 0.49 / 60;

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock speech.service outside.post');
};

// Every call that leaves the server goes through here, so tests replace it.
const outside = {
  post:
    env.nodeEnv === 'test'
      ? refuseInTests
      : async (form, apiKey) => {
          const res = await fetch(SARVAM_URL, {
            method: 'POST',
            headers: { 'api-subscription-key': apiKey },
            body: form,
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          const body = await res.json().catch(() => null);
          return { status: res.status, body };
        },
};

const config = () => integrations.sarvam();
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

/**
 * Turns a recording into text. Resolves to { transcript, language, seconds,
 * costInr }. Throws SpeechError: TOO_LONG for over 30 seconds, UNAVAILABLE
 * when Sarvam cannot be used, EMPTY when nothing was understood.
 */
const transcribe = async ({ buffer, mimetype, filename }) => {
  const { apiKey, model } = config();
  if (!apiKey) throw new SpeechError('UNAVAILABLE', 'Speech to text is not set up');

  const known = mp4Seconds(buffer);
  if (known !== null && known > MAX_SECONDS + 0.5) throw new SpeechError('TOO_LONG', 'Recordings can be 30 seconds at most');

  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimetype || 'audio/mp4' }), filename || 'command.m4a');
  form.append('model', model || 'saaras:v4');
  form.append('mode', 'transcribe');
  form.append('language_code', 'unknown');
  // Segment times tell us how long a webm recording was, for the cost log.
  form.append('timestamp_granularity', 'segment');

  let answer;
  try {
    answer = await outside.post(form, apiKey);
  } catch (err) {
    console.error('[speech] Sarvam could not be reached:', err.message);
    throw new SpeechError('UNAVAILABLE', 'Speech to text is not reachable right now');
  }

  const { status, body } = answer;
  if (status !== 200) {
    const message = String(body?.error?.message ?? '');
    console.error(`[speech] Sarvam answered ${status} (${body?.error?.code ?? 'no code'}):`, message.slice(0, 200));
    if (/duration|too long|30 ?s/i.test(message)) throw new SpeechError('TOO_LONG', 'Recordings can be 30 seconds at most');
    if (status === 400 || status === 422) throw new SpeechError('BAD_AUDIO', 'That recording could not be read');
    throw new SpeechError('UNAVAILABLE', 'Speech to text is not available right now');
  }

  const transcript = String(body?.transcript ?? '').trim();
  const lastEnd = Array.isArray(body?.segments) && body.segments.length ? Number(body.segments.at(-1).end) : null;
  const seconds = known ?? (Number.isFinite(lastEnd) ? lastEnd : null);
  if (!transcript) throw new SpeechError('EMPTY', "I didn't catch that");
  return {
    transcript,
    language: body?.language_code ?? null,
    seconds,
    costInr: seconds === null ? null : Math.round(seconds * INR_PER_SECOND * 10000) / 10000,
  };
};

module.exports = { outside, isConfigured, transcribe, mp4Seconds, SpeechError, MAX_SECONDS, INR_PER_SECOND };
