const { Router } = require('express');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const env = require('../config/env');
const controller = require('../controllers/invite.controller');

/**
 * Finding people and the invites that wait for them. Two routers, mounted at
 * /users and /invites (routes/index.js):
 *
 *   GET    /users/search?q=        people by the start of their username
 *   POST   /users/contacts         which of my contacts are on the app
 *   GET    /invites                the invites waiting for me
 *   POST   /invites/:id/accept     join that group
 *   DELETE /invites/:id            not now
 *
 * Adding to a group and inviting contacts are group routes
 * (POST /groups/:id/members, POST /groups/:id/invites).
 */
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

// Looking people up is counted per person: enough for typing a name and for
// a contacts screen, far too slow for walking through usernames or numbers.
const lookupLimiter = (limit) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `lookup:${req.user?._id ?? 'anonymous'}`,
    validate: { xForwardedForHeader: false },
    skip: () => env.nodeEnv === 'test',
  });

const contactString = z.string().trim().min(3).max(254);

const users = Router();
users.use(protect);
users.get(
  '/search',
  lookupLimiter(120),
  validate({ query: z.object({ q: z.string().trim().max(40).optional() }) }),
  controller.searchUsers
);
users.post(
  '/contacts',
  lookupLimiter(20),
  validate({
    body: z
      .object({
        phones: z.array(contactString).max(1000).optional(),
        emails: z.array(contactString).max(1000).optional(),
      })
      .strict(),
  }),
  controller.matchContacts
);

const invites = Router();
invites.use(protect);
invites.get('/', controller.listPending);
invites.post('/:inviteId/accept', validate({ params: z.object({ inviteId: objectId }) }), controller.acceptInvite);
invites.delete('/:inviteId', validate({ params: z.object({ inviteId: objectId }) }), controller.declineInvite);

module.exports = { users, invites };
