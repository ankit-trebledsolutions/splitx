const { Router } = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const { photoUpload, chatUpload, videoUpload } = require('../middleware/upload');
const aiLimiter = require('../middleware/aiLimiter');
const placesLimiter = require('../middleware/placesLimiter');
const faceScanLimiter = require('../middleware/faceScanLimiter');
const { inviteLimiter } = require('../middleware/guessLimiter');
const { TIME_12H } = require('../utils/itineraryTime');
const { INVITE_CODE_PATTERN } = require('../utils/inviteCode');
const Group = require('../models/Group');
const { listKey, listFields, timerAlert, subtasks, repeatField } = require('./taskFields');
const { groupExpenseBody, moneyAmount } = require('./expenseFields');
const groupController = require('../controllers/group.controller');
const inviteController = require('../controllers/invite.controller');
const expenseController = require('../controllers/expense.controller');
const messageController = require('../controllers/message.controller');
const taskController = require('../controllers/task.controller');
const reminderController = require('../controllers/reminder.controller');
const itineraryController = require('../controllers/itinerary.controller');
const photoController = require('../controllers/photo.controller');
const attractionController = require('../controllers/attraction.controller');
const stayController = require('../controllers/stay.controller');
const placeController = require('../controllers/place.controller');

const router = Router();
router.use(protect);

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

// Amounts are stored as plain numbers rounded to the cent (expense.service.js
// round2), and a group's balances are sums of them. Ten million per expense is
// far beyond any shared bill and keeps every total exact to the cent. It also
// stops 1e999 (JSON for Infinity) and numbers too long to show (moneyAmount,
// in expenseFields.js).

const webLink = z.string().max(500).regex(/^https?:\/\//i, 'Links must start with http:// or https://');

// A trip's destination as picked from the country and state lists (GET
// /places/countries). The codes are checked against the lists by the service;
// `location` is the typed text older app builds send instead.
const pickedDestination = z.object({
  countryCode: z.string().trim().length(2, 'Pick a country'),
  stateCode: z.string().trim().max(24).optional(),
});

// The lists a group's Tasks tab shows ("grocery", "chore", "bill"...), in
// order. Any short lower-case key is taken, so a new kind of list needs no
// server release; the same key twice would be the same tab twice.
const groupLists = z
  .array(listKey)
  .min(1, 'A group needs at least one list')
  .max(12)
  .refine((lists) => new Set(lists).size === lists.length, 'Each list can be there once');

const updateGroupSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({ lists: groupLists }).strict(),
};

const createGroupSchema = {
  body: z.object({
    name: z.string().min(2, 'Group name must be at least 2 characters').max(80),
    description: z.string().max(300).optional(),
    groupType: z.enum(Group.GROUP_TYPES).default('trip'),
    lists: groupLists.optional(),
    totalDays: z.number().int().min(1).max(365).optional(),
    startDate: z.coerce.date().optional(),
    location: z.string().max(120).optional(),
    destination: pickedDestination.optional(),
  }),
};

// An invite code as typed or tapped: 13 characters for groups made now, 8 for
// older groups (utils/inviteCode.js).
const inviteCodeField = z
  .string({ required_error: 'Invite code is required' })
  .trim()
  .regex(INVITE_CODE_PATTERN, 'That invite code is not valid');

const joinGroupSchema = {
  body: z.object({ inviteCode: inviteCodeField }),
};

// The code from an invite link (https://<host>/join/<code>), as typed or tapped.
const invitePreviewSchema = {
  params: z.object({ code: inviteCodeField }),
};

const groupParams = { params: z.object({ groupId: objectId }) };

const leaveGroupSchema = {
  params: z.object({ groupId: objectId }),
  // Only needed when the admin leaves a group of three or more.
  body: z.object({ newAdminId: objectId.optional() }).optional(),
};

const addMemberSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({ userId: objectId }).strict(),
};

// Contacts picked on the phone: each a phone number, an email, or both.
const inviteContactsSchema = {
  params: z.object({ groupId: objectId }),
  body: z
    .object({
      contacts: z
        .array(
          z.object({
            name: z.string().trim().max(80).optional(),
            phone: z.string().trim().max(40).optional(),
            email: z.string().trim().max(254).optional(),
          })
        )
        .min(1, 'Pick at least one contact')
        .max(50, 'Invite up to 50 people at a time'),
    })
    .strict(),
};

const removeMemberSchema = { params: z.object({ groupId: objectId, memberId: objectId }) };

// More than one admin per group: make a member an admin too, or a member again.
const memberRoleSchema = {
  params: z.object({ groupId: objectId, memberId: objectId }),
  body: z.object({ role: z.enum(['admin', 'member']) }).strict(),
};

const muteGroupSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({ muted: z.boolean() }),
};

const itineraryUndoSchema = {
  params: z.object({ groupId: objectId, draftId: z.string().regex(/^d_[A-Za-z0-9_-]{6,40}$/, 'Not a draft id') }),
};

// Admin controls: one or both switches.
const groupSettingsSchema = {
  params: z.object({ groupId: objectId }),
  body: z
    .object({ chatLocked: z.boolean().optional(), callsDisabled: z.boolean().optional() })
    .strict()
    .refine((body) => body.chatLocked !== undefined || body.callsDisabled !== undefined, {
      message: 'Send chatLocked or callsDisabled',
    }),
};

const simplifyDebtsSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({ enabled: z.boolean() }),
};

// "X paid Y": either of them records it. A missing side is the caller.
const recordPaymentSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    from: objectId.optional(),
    to: objectId.optional(),
    amount: moneyAmount.positive('Amount must be greater than 0'),
  }),
};

// The same body changes it: PATCH /expenses/:expenseId (expense.routes).
const createExpenseSchema = {
  params: z.object({ groupId: objectId }),
  body: groupExpenseBody,
};

const sendMessageSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    text: z.string().min(1, 'Message cannot be empty').max(2000),
    replyTo: objectId.optional(),
  }),
};

const messageParams = { params: z.object({ groupId: objectId, messageId: objectId }) };

const reactionSchema = {
  params: z.object({ groupId: objectId, messageId: objectId }),
  // One emoji; the service checks it is exactly one.
  body: z.object({ emoji: z.string().min(1, 'Choose an emoji').max(32) }),
};

const createTaskSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    title: z.string().min(1, 'Task title is required').max(200),
    notes: z.string().max(500).optional(),
    priority: z.enum(['high', 'med', 'low']).default('med'),
    assignees: z.array(objectId).optional(),
    dueAt: z.coerce.date().nullish(),
    subtasks: subtasks.optional(),
    ...listFields,
    // A reminder cannot be named yet: it is made after the task, and making
    // it fills `alert` in.
    alert: timerAlert.nullable().optional(),
    repeat: repeatField.optional(),
    // The starter items of a new group: added without a chat card or a
    // notification for each one.
    quiet: z.boolean().optional(),
    links: z
      // Web links only: every member's phone opens these with one tap.
      .array(z.object({ title: z.string().max(120).optional(), url: webLink }))
      .max(10)
      .optional(),
    source: z
      .object({
        message: objectId.optional(),
        user: objectId.optional(),
        text: z.string().max(2000).optional(),
        at: z.coerce.date().optional(),
      })
      .optional(),
  }),
};

const listTasksSchema = {
  params: z.object({ groupId: objectId }),
  query: z.object({ list: listKey.optional() }),
};

const createReminderSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    title: z.string().min(1, 'Reminder title is required').max(200),
    subtitle: z.string().max(200).optional(),
    remindAt: z.coerce.date(),
    // Who hears it. `audience` is the full choice; `scope` is what apps from
    // before it send ('group' = everyone). With neither, everyone. Scope
    // 'people' ("Pick", Dec 2026) is for the members listed in `people`.
    scope: z.enum(['group', 'me', 'people']).optional(),
    audience: z.enum(['me', 'assignees', 'everyone', 'people']).optional(),
    people: z.array(objectId).max(200).optional(),
    // "Also ring 1 hour before": minutes ahead of `remindAt`, up to a week.
    earlyMinutes: z.number().int().min(1).max(10080).nullable().optional(),
    repeatWeekly: z.boolean().optional(),
    // Daily, weekly or monthly; wins over repeatWeekly when both are sent.
    repeat: z.enum(['daily', 'weekly', 'monthly']).nullable().optional(),
    icon: z.string().max(40).optional(),
    task: objectId.optional(),
  }),
  query: z.object({ tz: z.string().max(64).optional() }),
};

const createItineraryDaySchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    title: z.string().min(1, 'Day title is required').max(120),
    date: z.coerce.date().nullish(),
    dayNumber: z.number().int().min(1).max(365).optional(),
    activities: z
      .array(
        z.object({
          time: z.string().max(20).optional(),
          endTime: z.string().max(20).optional(),
          title: z.string().min(1).max(200),
          location: z.string().max(200).optional(),
          icon: z.string().max(40).optional(),
          note: z.string().max(300).optional(),
        })
      )
      .optional(),
  }),
};

// The AI planner's form. Every choice is an enum and the one free-text field is
// short, which keeps what reaches the prompt small and predictable.
// destination, startDate and days are only used where the group has no value
// of its own (see resolveTrip in aiItinerary.service).
const generateItinerarySchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    destination: z.string().trim().min(2).max(120).optional(),
    startDate: z.coerce.date().nullish(),
    days: z.number().int().min(1).max(14).optional(),
    // Large groups are welcome; the server plans for at most 50 people.
    groupSize: z.number().int().min(1).max(1000).optional(),
    travellers: z.enum(['friends', 'couple', 'family_kids', 'with_elders', 'solo']),
    interests: z
      .array(
        z.enum([
          'sightseeing',
          'food',
          'nature',
          'adventure',
          'shopping',
          'nightlife',
          'spiritual',
          'history',
          'relaxing',
        ])
      )
      .min(1)
      .max(9),
    pace: z.enum(['relaxed', 'balanced', 'packed']),
    budget: z.enum(['budget', 'mid', 'premium']),
    transport: z.enum(['own_car', 'cab', 'public_transport', 'walking']),
    arrivalTime: z.string().regex(TIME_12H, 'Arrival time must look like 9:30 AM').nullish(),
    departureTime: z.string().regex(TIME_12H, 'Departure time must look like 9:30 AM').nullish(),
    food: z.enum(['vegetarian', 'non_veg', 'vegan', 'jain']).nullish(),
    // "Anything else?": the most important input (smart planner brief, 12 Dec).
    notes: z.string().trim().max(1000, 'Keep it to 1000 characters').optional().default(''),
    dayStart: z.enum(['early', 'normal', 'late']).optional().default('normal'),
    accessibility: z.enum(['none', 'limited_walking', 'wheelchair']).optional().default('none'),
    replace: z.boolean().optional().default(false),
  }),
};

// Talking to the AI planner. The app sends the conversation so far with every
// message; the server keeps none of it and sends OpenAI the latest turns only.
const itineraryChatSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    message: z.string().trim().min(1, 'Type a message').max(1000),
    history: z
      .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(4000) }))
      .max(40)
      .optional(),
    // The member's time zone, for "tomorrow". India when left out.
    tz: z.string().max(64).optional(),
  }),
};

// The changes to apply, as the chat returned them: only each one's `id` is
// read. Left out, every suggestion of the proposal is applied.
const itineraryChatApplySchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    proposalId: objectId,
    changes: z
      .array(z.object({ id: z.string().min(1).max(10) }))
      .min(1)
      .max(50)
      .optional(),
  }),
};

// The JSON add makes an emoji-and-colour tile only. Pictures come in through
// POST /:groupId/photos/upload, which stores the file itself. This route used
// to take any `imageUrl`, which put an outside address (a tracking pixel, say)
// on every member's phone; no app build since July 2026 sends one.
const addPhotoSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    emoji: z.string().max(8).optional(),
    color: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i, 'Colour must be a hex code')
      .optional(),
    imageUrl: z.undefined({ invalid_type_error: 'Upload the picture instead of sending its address' }),
    caption: z.string().max(200).optional(),
    taggedMembers: z.array(objectId).optional(),
  }),
};

const createAttractionSchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    name: z.string().min(1, 'Attraction name is required').max(120),
    category: z.string().max(60).optional(),
    rating: z.number().min(0).max(5).optional(),
    distanceKm: z.number().min(0).max(10000).optional(),
    emoji: z.string().max(8).optional(),
    // Set when it was picked from the suggestions: the provider's id, so the
    // same place is not offered again. Free text otherwise sends nothing.
    placeId: z.string().max(255).optional(),
  }),
};

const createStaySchema = {
  params: z.object({ groupId: objectId }),
  body: z.object({
    name: z.string().min(1, 'Stay name is required').max(120),
    stars: z.number().int().min(1).max(5).optional(),
    status: z.enum(['pending', 'confirmed', 'cancelled']).optional(),
    checkIn: z.coerce.date(),
    checkOut: z.coerce.date(),
    guests: z.number().int().min(1).max(50).optional(),
    pricePerNight: z.number().nonnegative(),
    amenities: z.array(z.string().max(40)).max(12).optional(),
    address: z.string().max(200).optional(),
    emoji: z.string().max(8).optional(),
    placeId: z.string().max(255).optional(),
  }),
};

// Suggested hotels / sights at the trip's destination (see
// services/placeSuggestion.service.js). `refresh=1` asks the provider again
// when the cached copy is older than ten minutes; it counts towards the caps.
const placeSuggestionsSchema = {
  params: z.object({ groupId: objectId, type: z.enum(['stay', 'attraction']) }),
  query: z.object({ refresh: z.enum(['0', '1']).optional() }),
};

// The trip's destination, set or changed after creation. Admin only.
const destinationSchema = {
  params: groupParams.params,
  body: z
    .object({
      location: z.string().trim().min(2, 'Add a destination').max(120).optional(),
      destination: pickedDestination.optional(),
    })
    .refine((body) => body.location || body.destination, { message: 'Add a destination' }),
};

const placeSession = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Not a session token');

// The name search on the Stays and Attractions tabs, within the trip's destination.
const placeSearchSchema = {
  params: groupParams.params,
  query: z.object({
    type: z.enum(['stay', 'attraction']),
    q: z.string().trim().min(1, 'Type a name to search for').max(60),
    // Optional: the app's own Google session token (a UUID), sent with every
    // search of one typing session and with the details of the place picked.
    session: placeSession.optional(),
  }),
};

// One picked Google place's details (name, address, location).
const placeDetailsSchema = {
  params: z.object({
    groupId: objectId,
    placeId: z.string().regex(/^[A-Za-z0-9_-]{10,300}$/, 'Not a place ID'),
  }),
  query: z.object({ session: placeSession.optional() }),
};

router.post('/', validate(createGroupSchema), groupController.createGroup);
router.get('/', groupController.listGroups);
router.post('/join', inviteLimiter, validate(joinGroupSchema), groupController.joinGroup);
// Ahead of /:groupId so "invites" is never read as a group id.
router.get('/invites/:code', inviteLimiter, validate(invitePreviewSchema), groupController.previewInvite);
router.get('/:groupId', validate(groupParams), groupController.getGroup);
router.patch('/:groupId', validate(updateGroupSchema), groupController.updateGroup);
router.delete('/:groupId', validate(groupParams), groupController.deleteGroup);
router.post('/:groupId/leave', validate(leaveGroupSchema), groupController.leaveGroup);
// Someone already on the app, added directly (found with GET /users/search
// or POST /users/contacts). They get a push.
router.post('/:groupId/members', validate(addMemberSchema), inviteController.addMember);
// Contacts who are not on the app yet: remembered until they sign up.
router.post('/:groupId/invites', validate(inviteContactsSchema), inviteController.inviteContacts);
router.delete('/:groupId/members/:memberId', validate(removeMemberSchema), groupController.removeMember);
router.patch('/:groupId/members/:memberId/role', validate(memberRoleSchema), groupController.setMemberRole);
router.put('/:groupId/mute', validate(muteGroupSchema), groupController.setMuted);
router.patch('/:groupId/settings', validate(groupSettingsSchema), groupController.updateSettings);
router.get('/:groupId/balances', validate(groupParams), groupController.getBalances);
router.put('/:groupId/simplify', validate(simplifyDebtsSchema), groupController.setSimplifyDebts);
router.post('/:groupId/payments', validate(recordPaymentSchema), groupController.recordPayment);
router.get('/:groupId/contributions', validate(groupParams), groupController.getContributions);

router.post('/:groupId/expenses', validate(createExpenseSchema), expenseController.createExpense);
router.get('/:groupId/expenses', validate(groupParams), expenseController.listExpenses);

router.get('/:groupId/messages', validate(groupParams), messageController.listMessages);
router.post('/:groupId/messages', validate(sendMessageSchema), messageController.sendMessage);
// "Mark as read" on a chat notification.
router.post('/:groupId/messages/read', validate(groupParams), messageController.markRead);
// A notification for this chat reached the phone (two grey ticks).
router.post('/:groupId/messages/delivered', validate(groupParams), messageController.markDelivered);
router.post(
  '/:groupId/messages/upload',
  validate(groupParams),
  chatUpload.single('file'),
  messageController.sendAttachment
);
router.delete('/:groupId/messages/:messageId', validate(messageParams), messageController.deleteMessage);
router.get('/:groupId/messages/:messageId/info', validate(messageParams), messageController.messageInfo);
router.put('/:groupId/messages/:messageId/reaction', validate(reactionSchema), messageController.react);
router.delete('/:groupId/messages/:messageId/reaction', validate(messageParams), messageController.unreact);

router.get('/:groupId/tasks', validate(listTasksSchema), taskController.listTasks);
router.post('/:groupId/tasks', validate(createTaskSchema), taskController.createTask);

router.get('/:groupId/reminders', validate(groupParams), reminderController.listReminders);
router.post('/:groupId/reminders', validate(createReminderSchema), reminderController.createReminder);

router.get('/:groupId/itinerary', validate(groupParams), itineraryController.listDays);
router.post('/:groupId/itinerary', validate(createItineraryDaySchema), itineraryController.createDay);
router.get('/:groupId/itinerary/generate', validate(groupParams), itineraryController.getGeneration);
router.post(
  '/:groupId/itinerary/generate',
  aiLimiter,
  validate(generateItinerarySchema),
  itineraryController.startGeneration
);
router.post('/:groupId/itinerary/ai/chat', aiLimiter, validate(itineraryChatSchema), itineraryController.chat);
// Puts back the days a Tell Daizo itinerary change touched (kept 24 hours).
router.post('/:groupId/itinerary/undo/:draftId', validate(itineraryUndoSchema), itineraryController.undo);
router.post(
  '/:groupId/itinerary/ai/chat/apply',
  validate(itineraryChatApplySchema),
  itineraryController.applyChat
);

router.get('/:groupId/photos', validate(groupParams), photoController.listPhotos);
router.post('/:groupId/photos', validate(addPhotoSchema), photoController.addPhoto);
router.post(
  '/:groupId/photos/upload',
  validate(groupParams),
  photoUpload.single('photo'),
  photoController.uploadPhoto
);
router.post(
  '/:groupId/videos/upload',
  validate(groupParams),
  videoUpload.fields([
    { name: 'video', maxCount: 1 },
    { name: 'poster', maxCount: 1 },
  ]),
  photoController.uploadVideo
);
// Face Scan: the picture to look for (same field and limits as a photo
// upload, but it is not stored), and how many photos still wait to be scanned.
router.post(
  '/:groupId/face-scan',
  faceScanLimiter,
  validate(groupParams),
  photoUpload.single('photo'),
  photoController.faceScan
);
router.get('/:groupId/face-scan', validate(groupParams), photoController.faceScanStatus);

router.get('/:groupId/attractions', validate(groupParams), attractionController.listAttractions);
router.post('/:groupId/attractions', validate(createAttractionSchema), attractionController.createAttraction);

router.get('/:groupId/suggestions/:type', placesLimiter, validate(placeSuggestionsSchema), placeController.suggestions);
router.get('/:groupId/places/search', placesLimiter.search, validate(placeSearchSchema), placeController.search);
router.get(
  '/:groupId/places/details/:placeId',
  placesLimiter.search,
  validate(placeDetailsSchema),
  placeController.details
);
router.patch('/:groupId/destination', validate(destinationSchema), groupController.setDestination);

router.get('/:groupId/stays', validate(groupParams), stayController.listStays);
router.post('/:groupId/stays', validate(createStaySchema), stayController.createStay);

module.exports = router;
