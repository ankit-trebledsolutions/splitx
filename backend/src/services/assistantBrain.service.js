const env = require('../config/env');
const integrations = require('../integrations/store');
const ai = require('./ai.service');
const { textCostUsd } = require('../utils/openaiPrices');

/**
 * The part of Tell Daizo that understands a command: one OpenAI call
 * (Responses API) with Structured Outputs, so the answer is always the same
 * JSON shape (spec 4). Same key as the trip planner. What it returns is only a
 * suggestion: assistant.service checks every id, time and amount against the
 * database before anything is shown, and nothing is saved until the person
 * taps "Set it".
 *
 * Model: gpt-6.1-terra by default (admin panel, OpenAI card, "Tell Daizo and
 * bill scan model"). Rishi's spec named gpt-5-mini, which OpenAI shuts down
 * on 11 Dec 2026 and names gpt-6.1-terra as its replacement.
 */

const TIMEOUT_MS = 20 * 1000;
const DEFAULT_MODEL = 'gpt-6.1-terra';
// How long the model thinks before answering (admin panel, OpenAI card,
// "Tell Daizo thinking"). none answers fastest, which Rishi's brief of
// 12 Dec 2026 asks for (under 2 seconds). Dates and times are worked out on
// the server, so the model has little left to reason about.
const EFFORTS = ['none', 'low', 'medium'];
const DEFAULT_EFFORT = 'none';

const KINDS = ['reminder', 'task', 'list_items', 'expense', 'timer', 'today', 'itinerary', 'unknown'];

const refuseInTests = () => {
  throw new Error('No outside calls in tests: mock assistantBrain.service outside.respond');
};

// Every call that leaves the server goes through here, so tests replace it.
const outside = {
  respond: env.nodeEnv === 'test' ? refuseInTests : (body) => ai.respondOnce(body, { timeoutMs: TIMEOUT_MS }),
};

const config = () => {
  const openai = integrations.openai();
  return {
    apiKey: openai.apiKey,
    model: openai.assistantModel || DEFAULT_MODEL,
    effort: EFFORTS.includes(openai.assistantEffort) ? openai.assistantEffort : DEFAULT_EFFORT,
  };
};
const isConfigured = () => Boolean(config().apiKey);

class BrainError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // UNAVAILABLE
  }
}

const SYSTEM = `You are Daizo's voice assistant, "Tell Daizo". People in India speak or type one short command in English, Hindi or Hinglish (often Hindi written in Roman letters). Turn it into drafts: answer only with the JSON the format asks for.

What each kind means:
- reminder: remind someone at a time ("yaad dilao", "remind me", "uthana" = wake me up). Rings as an alarm.
- task: something to do, with or without a due time, that is not mainly a reminder.
- list_items: things to buy or add to a list ("doodh aur ande lene hain"). One entry in items per thing, with quantity and section (dairy, vegetables, fruits, bakery, household, snacks, other) when you can tell.
- expense: money someone paid ("maine 2400 ka DMart diya, sabme barabar").
- timer: a focus timer of some minutes, on an existing open task (taskId) or a new task (title).
- today: they ask what they have to do today ("aaj kya karna hai").
- itinerary: only when the context group's type is "trip": a change to the trip's day-by-day plan, or a request for places or events to add to it ("instead of the market on day 1, Burger Factory", "make day 2 lighter", "add a late night party", "any concert while we are there?"). Leave the other fields empty; the trip planner handles it.
- unknown: anything else.
One command can hold several drafts ("doodh lena hai aur Meera ko kal 7 baje yaad dilana" is list_items plus reminder).

Fields (use "" , 0 or [] for anything that does not apply):
- groupId: the group it belongs to. When the context has a group, always that group's id. With no group: the id of a group the person names ("Flat 302 mein"), or the one group that has a person they name; if a named person is in several of their groups, set question asking which group and leave groupId ""; otherwise "" (personal, "Just me").
- title: short, in English or as said ("Pay rent", "Wake up", "Doodh" can be "Milk"). For an expense, title is "".
- inMinutes: when the time is said relative to now ("in 1 minute", "after 2 hours", "aadhe ghante mein", "10 minute baad"), how many minutes from now (1 minute = 1, 2 hours = 120, half an hour = 30), and leave day and time "". Otherwise 0.
- day: the day as they named it, as one word, never a date you work out from it: "today" (aaj), "tomorrow" (kal; for money already spent kal is yesterday, which needs no day), "day_after" (parso), or a weekday in English ("saturday" for "Saturday", "shanivaar", "next Saturday"). Only when they name a date ("25 December", "15 tareekh") or "next week": that date as "YYYY-MM-DD", worked out from "now" ("next week" is next Monday). "" when no day is said. The server turns the word into a date in their time zone: say "tomorrow" even late at night.
- time: the clock time said, 24-hour "HH:mm" ("4 baje shaam" = "16:00", "subah 9 baje" = "09:00", "raat 10 baje" = "22:00", "at 4" = the next 4 o'clock that makes sense). A part of the day with no clock time: subah/morning "09:00", dopahar/afternoon "14:00", shaam/evening "18:00", raat/night "21:00". "" when no time is said (a reminder then rings at 9 AM; a task has no time). Never for "in so many minutes" (use inMinutes).
- repeat: "daily", "weekly", "monthly" or "".
- forIds: member ids the reminder or task is for, matched by name from the group's members. Nicknames and spellings count ("Amaan", "aman bhai" match Aman). "me", "mujhe", "main" is the person themself (their id). If a name matches nobody or more than one member, leave forIds [] and set question, for example "Which Aman? Aman Gupta or Aman Shah". With no group, forIds is [].
- list: for list_items, one of the group's lists: "grocery" for food and shopping if the group has it, otherwise "todo". With no group: "grocery" for shopping, else "todo".
- amount: as a number, in the person's currency (context "currency"; "500 rupaye", "20 dollars" and "20" are all just the number). paidById: who paid (default the person themself). participantIds: who shares it (default everyone in the group; [] with no group). category: one of food, shopping, travel, stay, fun, utilities, health, education, rent, general. description: shop or what it was for ("DMart").
- minutes: for a timer. taskId: an open task's id only when the command clearly names it.
- language: "en", "hi" or "hi-en" (Hinglish), as they spoke.
- spoken: one short, friendly sentence in the language and script they used, saying what you understood ("Okay, I'll remind Aman on Sunday at 10 AM."). Write any money with the context's currency symbol, whole units ("₹500", "$20"). Say the day the way they said it ("kal", "tomorrow", "Sunday"), never a date or weekday you worked out. For unknown, say what you can do: "Try: remind Aman to pay rent on Sunday". For today, leave spoken "" (the server fills it in).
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
    day: { type: 'string' },
    time: { type: 'string' },
    inMinutes: { type: 'integer' },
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
    'day',
    'time',
    'inMinutes',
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

const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    language: { type: 'string' },
    drafts: { type: 'array', items: draftSchema },
    question: { type: 'string' },
    spoken: { type: 'string' },
  },
  required: ['language', 'drafts', 'question', 'spoken'],
  additionalProperties: false,
};

// OpenAI Structured Outputs: the answer must match ANSWER_SCHEMA.
const FORMAT = { type: 'json_schema', name: 'make_drafts', strict: true, schema: ANSWER_SCHEMA };

const UNKNOWN = (spoken) => ({
  language: 'en',
  drafts: [],
  question: '',
  spoken: spoken || 'Try: remind Aman to pay rent on Sunday.',
});

const requestFor = (text, context, model, effort = DEFAULT_EFFORT) => ({
  model,
  instructions: SYSTEM,
  input: [{ role: 'user', content: `Context:\n${JSON.stringify(context)}\n\nCommand:\n${text}` }],
  // No thinking unless the admin panel asks for it: the fastest answer.
  reasoning: { effort },
  text: { verbosity: 'low', format: FORMAT },
  max_output_tokens: 4000,
  // Nothing about the command is kept on OpenAI's side after the answer.
  store: false,
});

/**
 * Asks OpenAI what `text` means, given `context` (see assistant.service
 * contextFor). Resolves to { answer, inputTokens, outputTokens,
 * reasoningTokens, costUsd, model, effort }, where answer has the
 * ANSWER_SCHEMA shape. Throws BrainError.
 */
const understand = async (text, context) => {
  const { apiKey, model, effort } = config();
  if (!apiKey) throw new BrainError('UNAVAILABLE', 'Tell Daizo is not set up yet');

  let result;
  try {
    result = await outside.respond(requestFor(text, context, model, effort));
  } catch (err) {
    if (!(err instanceof ai.AiError)) throw err;
    const cost = {
      inputTokens: err.usage?.inputTokens ?? 0,
      outputTokens: err.usage?.outputTokens ?? 0,
      reasoningTokens: err.usage?.reasoningTokens ?? 0,
      model,
      effort,
    };
    // Refused or cut short: a command it could not make sense of, not an outage.
    if (err.kind === 'REFUSED' || err.kind === 'TRUNCATED' || err.kind === 'BAD_OUTPUT' || err.kind === 'EMPTY') {
      return { answer: UNKNOWN(), ...cost, costUsd: textCostUsd(model, err.usage) };
    }
    console.error(`[assistant] OpenAI call failed (${err.kind})`);
    throw new BrainError('UNAVAILABLE', 'Tell Daizo is not available right now');
  }

  const usedModel = result.aiModel || model;
  const cost = {
    inputTokens: result.usage?.inputTokens ?? 0,
    outputTokens: result.usage?.outputTokens ?? 0,
    reasoningTokens: result.usage?.reasoningTokens ?? 0,
    costUsd: textCostUsd(model, result.usage),
    model: usedModel,
    effort,
  };
  const answer = result.data;
  if (!answer || typeof answer !== 'object' || !Array.isArray(answer.drafts)) return { answer: UNKNOWN(), ...cost };
  return { answer, ...cost };
};

module.exports = { outside, isConfigured, understand, requestFor, BrainError, KINDS, FORMAT, SYSTEM, DEFAULT_EFFORT };
