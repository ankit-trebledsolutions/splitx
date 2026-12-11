/**
 * What OpenAI charges, for the cost logs of Tell Daizo and the bill scan
 * (OpenAI's list prices, checked 9 Dec 2026 on developers.openai.com/api/docs/pricing).
 * Only an estimate for the logs: the bill on OpenAI's side is what counts.
 *
 * A model missing here is costed as gpt-6.1-terra, the default.
 */

// US dollars per million tokens.
const TEXT = {
  'gpt-6.1-terra': { input: 1, cached: 0.05, output: 5 },
  'gpt-5-mini': { input: 0.25, cached: 0.025, output: 2 },
  // OpenAI's "most efficient" model (11 Dec 2026), if it is set for Tell
  // Daizo in the admin panel. Its cached price was not checked: counted as fresh.
  'gpt-6-luna': { input: 0.1, cached: 0.1, output: 0.5 },
};
const DEFAULT_TEXT = TEXT['gpt-6.1-terra'];

// US dollars per minute of audio.
const TRANSCRIBE = {
  'gpt-transcribe': 0.0045,
  'gpt-4o-mini-transcribe': 0.003,
  'gpt-4o-transcribe': 0.006,
};
const DEFAULT_TRANSCRIBE = TRANSCRIBE['gpt-transcribe'];

const round6 = (n) => Math.round(n * 1e6) / 1e6;

// usage: { inputTokens, cachedTokens, outputTokens } (ai.service usageOf).
const textCostUsd = (model, usage) => {
  if (!usage) return 0;
  const price = TEXT[model] ?? DEFAULT_TEXT;
  const cached = Math.min(usage.cachedTokens ?? 0, usage.inputTokens ?? 0);
  const fresh = (usage.inputTokens ?? 0) - cached;
  return round6((fresh * price.input + cached * price.cached + (usage.outputTokens ?? 0) * price.output) / 1e6);
};

const audioCostUsd = (model, seconds) =>
  Number.isFinite(seconds) ? round6(((TRANSCRIBE[model] ?? DEFAULT_TRANSCRIBE) * seconds) / 60) : null;

module.exports = { TEXT, TRANSCRIBE, textCostUsd, audioCostUsd };
