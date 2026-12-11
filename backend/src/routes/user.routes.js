const { Router } = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { protect } = require('../middleware/auth');
const controller = require('../controllers/auth.controller');
const { photoUpload } = require('../middleware/upload');

const router = Router();

// The body is optional. `authorizationCode` is a fresh one from Sign in with
// Apple, for an Apple account, so Apple can be told to forget the sign-in
// (services/appleRevoke.service.js). Anything else in the body is ignored.
const deleteMeSchema = {
  body: z
    .object({ authorizationCode: z.string().trim().min(1).max(4096).nullish() })
    .optional()
    .transform((body) => body ?? {}),
};

router.delete('/me', protect, validate(deleteMeSchema), controller.deleteMe);
// Your profile photo: multipart "photo" in, { user } out. Members of your groups see it.
router.put('/me/avatar', protect, photoUpload.single('photo'), controller.setAvatar);
router.delete('/me/avatar', protect, controller.removeAvatar);

module.exports = router;
