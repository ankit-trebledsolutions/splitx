const sdk = require('@anthropic-ai/sdk');
const env = require('../config/env');
const integrations = require('../integrations/store');

const Anthropic = sdk.default ?? sdk;

/**
 * The part of Tell Daizo that understands a command: one Claude call with a
 * strict tool, so the answer is always the same JSON shape (spec 4). What it
 * returns is only a suggestion: assistant.service checks every id, time and
 * amount against the database before anything is shown, and nothing is saved
 * until the person taps "Set it".
 */

const TIMEOUT_MS = 20 * 1000;
// Claude Haiku 5.5, Dec 2026: $0.10 / $0.50 per million tokens in / out.
const USD_PER_INPUT_TOKEN = 0.1 / 1e6;
const USD_PER_OUTPUT_TOKEN = 0.5 / 1e6;

const KINDS = ['reminder', 'task', 'list_items', 'expense', 'timer', 'today', 'unknown'];

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock assistantBrain.service outside.create');
};

let cached = { apiKey: null, client: null };
const clientFor = (apiKey) => {
  if (cached.apiKey !== apiKey) {
    cached = { apiKey, client: new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: 1 }) };
  }
  return cached.client;
};

// Every call that leaves the server goes through here, so tests replace it.
const outside = {
  create: env.nodeEnv === 'test' ? refuseInTests : (apiKey, body) => clientFor(apiKey).messages.create(body),
};

const config = () => integrations.anthropic();
const isConfigured = () => Boolean(config().apiKey);

class BrainError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // UNAVAILABLE
  }
}

const SYSTEM = `You are Daizo's voice assistant, "Tell Daizo". People in India speak or type one short command in English, Hindi or Hinglish (often Hindi written in Roman letters). Turn it into drafts by calling the make_drafts tool exactly once. Never answer in plain text.

What each kind means:
- reminder: remind someone at a time ("yaad dilao", "remind me", "uthana" = wake me up). Rings as an alarm.
- task: something to do, with or without a due time, that is not mainly a reminder.
- list_items: things to buy or add to a list ("doodh aur ande lene hain"). One entry in items per thing, with quantity and section (dairy, vegetables, fruits, bakery, household, snacks, other) when you can tell.
- expense: money someone paid ("maine 2400 ka DMart diya, sabme barabar").
- timer: a focus timer of some minutes, on an existing open task (taskId) or a new task (title).
- today: they ask what they have to do today ("aaj kya karna hai").
- unknown: anything else.
One command can hold several drafts ("doodh lena hai aur Meera ko kal 7 baje yaad dilana" is list_items plus reminder).

Fields (use "" , 0 or [] for anything that does not apply):
- groupId: the group it belongs to. When the context has a group, always that group's id. With no group: the id of a group the person names ("Flat 302 mein"), or the one group that has a person they name; if a named person is in several of their groups, set question asking which group and leave groupId ""; otherwise "" (personal, "Just me").
- title: short, in English or as said ("Pay rent", "Wake up", "Doodh" can be "Milk"). For an expense, title is "".
- when: local date and time as "YYYY-MM-DD HH:mm" in the person's time zone, worked out from "now". Understand kal (tomorrow, or yesterday only for money already spent), parso, subah (morning), dopahar, shaam (evening), raat (night), "10 baje", "aadhe ghante mein", "next week", weekday names. A time already past today means the next day. A reminder with no time: 09:00. A task with no time: "".
- repeat: "daily", "weekly", "monthly" or "".
- forIds: member ids the reminder or task is for, matched by name from the group's members. Nicknames and spellings count ("Amaan", "aman bhai" match Aman). "me", "mujhe", "main" is the person themself (their id). If a name matches nobody or more than one member, leave forIds [] and set question, for example "Which Aman? Aman Gupta or Aman Shah". With no group, forIds is [].
- list: for list_items, one of the group's lists: "grocery" for food and shopping if the group has it, otherwise "todo". With no group: "grocery" for shopping, else "todo".
- amount: rupees as a number. paidById: who paid (default the person themself). participantIds: who shares it (default everyone in the group; [] with no group). category: one of food, shopping, travel, stay, fun, utilities, health, education, rent, general. description: shop or what it was for ("DMart").
- minutes: for a timer. taskId: an open task's id only when the command clearly names it.
- language: "en", "hi" or "hi-en" (Hinglish), as they spoke.
- spoken: one short, friendly sentence in the language and script they used, saying what you understood ("Okay, I'll remind Aman on Sunday at 10 AM."). For unknown, say what you can do: "Try: remind Aman to pay rent on Sunday". For today, leave spoken "" (the server fills it in).
- question: "" unless you must ask something to go on.`;

const itemSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    quantity: { type: 'string' },
    section: { type: 'string' },
  },
  required: ['title', 'quantity', 'section'],
  additionalProperties: false,
};

const draftSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: KINDS },
    groupId: { type: 'string' },
    title: { type: 'string' },
    when: { type: 'string' },
    repeat: { type: 'string', enum: ['', 'daily', 'weekly', 'monthly'] },
    forIds: { type: 'array', items: { type: 'string' } },
    list: { type: 'string' },
    items: { type: 'array', items: itemSchema },
    amount: { type: 'number' },
    paidById: { type: 'string' },
    participantIds: { type: 'array', items: { type: 'string' } },
    category: { type: 'string' },
    description: { type: 'string' },
    minutes: { type: 'integer' },
    taskId: { type: 'string' },
  },
  required: [
    'kind',
    'groupId',
    'title',
    'when',
    'repeat',
    'forIds',
    'list',
    'items',
    'amount',
    'paidById',
    'participantIds',
    'category',
    'description',
    'minutes',
    'taskId',
  ],
  additionalProperties: false,
};

const TOOL = {
  name: 'make_drafts',
  description: 'Return what the command asks for, as drafts the person will confirm. Call this exactly once.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      language: { type: 'string' },
      drafts: { type: 'array', items: draftSchema },
      question: { type: 'string' },
      spoken: { type: 'string' },
    },
    required: ['language', 'drafts', 'question', 'spoken'],
    additionalProperties: false,
  },
};

const costOf = (usage) => {
  if (!usage) return { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const input =
    (usage.input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0) * 1.25 +
    (usage.cache_read_input_tokens ?? 0) * 0.1;
  const output = usage.output_tokens ?? 0;
  return {
    inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    outputTokens: output,
    costUsd: Math.round((input * USD_PER_INPUT_TOKEN + output * USD_PER_OUTPUT_TOKEN) * 1e6) / 1e6,
  };
};

const UNKNOWN = (spoken) => ({
  language: 'en',
  drafts: [],
  question: '',
  spoken: spoken || 'Try: remind Aman to pay rent on Sunday.',
});

/**
 * Asks Claude what `text` means, given `context` (see assistant.service
 * contextFor). Resolves to { answer, inputTokens, outputTokens, costUsd,
 * model }, where answer has the make_drafts shape. Throws BrainError.
 */
const understand = async (text, context) => {
  const { apiKey, model } = config();
  if (!apiKey) throw new BrainError('UNAVAILABLE', 'Tell Daizo is not set up yet');
  const usedModel = model || 'claude-haiku-5-5';

  let response;
  try {
    response = await outside.create(apiKey, {
      model: usedModel,
      max_tokens: 4096,
      // Low effort keeps the answer inside the 3 second target (spec rule 5).
      output_config: { effort: 'low' },
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      tools: [TOOL],
      tool_choice: { type: 'auto' },
      messages: [
        {
          role: 'user',
          content: `Context:\n${JSON.stringify(context)}\n\nCommand:\n${text}`,
        },
      ],
    });
  } catch (err) {
    const status = err?.status ?? null;
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      console.error(`[assistant] Claude refused the key (${status}):`, err.message);
    } else if (err instanceof Anthropic.RateLimitError) {
      console.error('[assistant] Claude rate limit:', err.message);
    } else if (err instanceof Anthropic.APIConnectionError) {
      console.error('[assistant] Claude could not be reached:', err.message);
    } else {
      console.error(`[assistant] Claude call failed (${status ?? 'no status'}):`, err?.message);
    }
    throw new BrainError('UNAVAILABLE', 'Tell Daizo is not available right now');
  }

  const cost = { ...costOf(response.usage), model: usedModel };
  if (response.stop_reason === 'refusal') return { answer: UNKNOWN(), ...cost };
  const call = (response.content ?? []).find((block) => block.type === 'tool_use' && block.name === TOOL.name);
  if (!call || typeof call.input !== 'object' || !Array.isArray(call.input?.drafts)) {
    const said = (response.content ?? []).find((block) => block.type === 'text')?.text;
    return { answer: UNKNOWN(said?.slice(0, 200)), ...cost };
  }
  return { answer: call.input, ...cost };
};

module.exports = { outside, isConfigured, understand, BrainError, KINDS, TOOL, SYSTEM, costOf };
