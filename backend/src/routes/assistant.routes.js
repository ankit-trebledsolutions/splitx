const { Router } = require('express');
const multer = require('multer');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { requestCurrency } = require('../utils/money');
const assistantService = require('../services/assistant.service');

/**
 * Tell Daizo (spec "Tell Daizo voice spec - Dec 2026"):
 *   POST /assistant/text    { text, groupId?, tz?, source? }        -> drafts
 *   POST /assistant/voice   multipart audio + groupId, tz, source  -> drafts
 *   POST /assistant/commit  { draftId, edits?, source? }           -> { created }
 *   POST /assistant/transcribe  multipart audio (+ tz)             -> { text }
 *   GET  /assistant/jobs/:jobId                                    -> { status, result, message }
 */

const { buildAiLimiter } = require('../middleware/aiLimiter');
const appRelease = require('../services/appRelease.service');

// The first builds that wait for a 202 job (Rishi's build 43: Android
// versionCode 14, iPhone build 43). Older ones get every answer directly, as
// before; a caller that names no build (curl, tests) gets jobs.
const JOB_MIN_BUILD = { android: 14, ios: 43 };
const takesJobs = (req) => {
  const build = appRelease.buildOf(req.get('X-App-Build'));
  const platform = appRelease.platformOf(req.get('X-App-Platform'));
  if (build === null || !platform) return true;
  return build >= (JOB_MIN_BUILD[platform] ?? Infinity);
};

const router = Router();

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
// An empty groupId means "Just me" or Home (spec 2.1).
const optionalGroup = z
  .union([objectId, z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);
const common = {
  groupId: optionalGroup,
  tz: z.string().trim().max(64).optional(),
  source: z.enum(['phone', 'watch']).optional(),
  // "itinerary" when opened from a trip's itinerary (brief, 11 Dec).
  focus: z
    .union([z.enum(['itinerary']), z.literal('')])
    .optional()
    .transform((value) => value || undefined),
  // The draftId of the itinerary draft this answers or refines.
  followUpId: z.string().trim().max(64).optional(),
};

const textSchema = { body: z.object({ text: z.string().trim().min(1, 'Say something').max(1000), ...common }) };
const voiceSchema = { body: z.object(common) };

const itemSchema = z.object({
  title: z.string().max(200),
  quantity: z.string().max(60).nullish(),
  section: z.string().max(40).nullish(),
});
const commitSchema = {
  body: z.object({
    draftId: z.string().trim().min(1).max(64),
    edits: z
      .object({
        title: z.string().max(200).optional(),
        remindAt: z.string().datetime({ offset: true }).nullable().optional(),
        repeat: z.enum(['daily', 'weekly', 'monthly']).nullable().optional(),
        for: z.array(objectId).max(50).optional(),
        list: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/, 'Unknown list').optional(),
        items: z.array(itemSchema).max(30).optional(),
        amount: z.number().positive('The amount must be more than 0').max(1e8).optional(),
        paidBy: objectId.optional(),
        participants: z.array(objectId).min(1).max(100).optional(),
        category: z.string().max(30).optional(),
        description: z.string().max(200).optional(),
        minutes: z.number().int().min(1).max(600).optional(),
        // Itinerary drafts: the changes as the app got them (applied from the
        // server's own copy; an empty list applies none) and the picked suggestions.
        changes: z.array(z.any()).max(100).optional(),
        suggestionIds: z.array(z.string().trim().max(20)).max(10).optional(),
      })
      .nullish()
      .transform((edits) => edits ?? {}),
    source: z.enum(['phone', 'watch']).optional(),
  }),
};

// 30 seconds of compressed speech is far below 2 MB (spec 2.1). Held in memory
// only, handed to OpenAI and dropped: never written to disk (spec rule 3).
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
const AUDIO_TYPES = /^(audio\/|video\/mp4$|video\/webm$|application\/octet-stream$)/;
const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname !== 'audio') cb(ApiError.badRequest('Send the recording as "audio"'));
    else if (AUDIO_TYPES.test(file.mimetype)) cb(null, true);
    else cb(ApiError.badRequest('The recording must be an audio file (m4a or webm)'));
  },
});

// Voice notes for the Plan with AI form: up to 2 minutes, at most 5 MB (brief, 12 Dec).
const MAX_NOTE_BYTES = 5 * 1024 * 1024;
const noteUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_NOTE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname !== 'audio') cb(ApiError.badRequest('Send the recording as "audio"'));
    else if (AUDIO_TYPES.test(file.mimetype)) cb(null, true);
    else cb(ApiError.badRequest('The recording must be an audio file (m4a or webm)'));
  },
});
const transcribeSchema = { body: z.object({ tz: z.string().trim().max(64).optional() }) };
// Free, so a brake of its own: 30 notes in 15 minutes is far more than anyone speaks.
const transcribeLimiter = buildAiLimiter({ limit: 30 });

router.use(protect);

router.post(
  '/text',
  validate(textSchema),
  asyncHandler(async (req, res) => {
    const answer = await assistantService.askOrJob({
      user: req.user,
      ...req.body,
      // Amounts in the answer, in the currency the app shows (X-Currency).
      currency: requestCurrency(req),
      jobs: takesJobs(req),
    });
    if (answer.jobId) res.status(202).json({ success: true, data: { jobId: answer.jobId } });
    else res.json({ success: true, data: answer.data });
  })
);

router.post(
  '/voice',
  audioUpload.single('audio'),
  validate(voiceSchema),
  asyncHandler(async (req, res) => {
    if (!req.file?.buffer?.length) throw ApiError.badRequest('Send the recording as "audio"');
    const audio = req.file;
    let pending = null;
    try {
      const answer = await assistantService.askOrJob({
        user: req.user,
        audio,
        ...req.body,
        currency: requestCurrency(req),
        jobs: takesJobs(req),
      });
      if (answer.jobId) {
        pending = answer.work;
        res.status(202).json({ success: true, data: { jobId: answer.jobId } });
      } else res.json({ success: true, data: answer.data });
    } finally {
      // Nothing of the recording is kept once it has been read (spec rule 3);
      // a job still working lets go of it when it is done.
      const drop = () => {
        audio.buffer = null;
      };
      if (pending) pending.then(drop, drop);
      else drop();
      req.file = null;
    }
  })
);

router.get(
  '/jobs/:jobId',
  validate({ params: z.object({ jobId: z.string().trim().min(3).max(40) }) }),
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: assistantService.jobStatus(req.user, req.params.jobId) });
  })
);

router.post(
  '/transcribe',
  transcribeLimiter,
  noteUpload.single('audio'),
  validate(transcribeSchema),
  asyncHandler(async (req, res) => {
    if (!req.file?.buffer?.length) throw ApiError.badRequest('Send the recording as "audio"');
    const audio = req.file;
    try {
      const data = await assistantService.transcribeNote({ user: req.user, audio });
      res.json({ success: true, data });
    } finally {
      // Nothing of the recording is kept once it has been read.
      audio.buffer = null;
      req.file = null;
    }
  })
);

router.post(
  '/commit',
  validate(commitSchema),
  asyncHandler(async (req, res) => {
    const data = await assistantService.commit({ user: req.user, ...req.body });
    res.status(201).json({ success: true, data });
  })
);

module.exports = router;
