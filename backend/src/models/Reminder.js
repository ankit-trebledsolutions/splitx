const mongoose = require('mongoose');

const reminderSchema = new mongoose.Schema(
  {
    // Null for a personal reminder, which belongs to no group and is always
    // scope 'me'.
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Group',
      default: null,
      index: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    subtitle: { type: String, trim: true, maxlength: 200, default: '' },
    remindAt: { type: Date, required: true },
    // 'group' rings for every member, 'me' only for the creator.
    scope: { type: String, enum: ['group', 'me'], default: 'group' },
    // Who hears a shared one: 'everyone' in the group, only the linked
    // task's 'assignees', or the 'people' its creator picked (and the creator).
    // 'me' goes with scope 'me' and nothing else: scope says who can see the
    // reminder, audience who it rings for. The app is shown scope 'people'
    // for a picked one (reminder.service present).
    audience: { type: String, enum: ['me', 'assignees', 'everyone', 'people'], default: 'everyone' },
    // The members a 'people' reminder is for (Dec 2026). Empty otherwise.
    people: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // The linked task's assignees, kept in step with the task so that ringing
    // needs no second lookup. Only read while audience is 'assignees'.
    assignees: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // "Also ring 1 hour before": this many minutes early as well. The early
    // ring is a reminder of its own, linked back through `earlyOf`, so phones
    // set it like any other alarm.
    earlyMinutes: { type: Number, min: 1, max: 10080, default: null },
    earlyOf: { type: mongoose.Schema.Types.ObjectId, ref: 'Reminder', default: null, index: true },
    // How it comes back: 'daily', 'weekly', 'monthly', or null for once.
    // `repeatWeekly` is the older switch, kept in step (true exactly when this
    // is 'weekly') for app versions that only know that one. A reminder from
    // before `repeat` has only `repeatWeekly` (see reminder.service repeatKind).
    repeat: { type: String, enum: ['daily', 'weekly', 'monthly', null], default: undefined },
    // "Repeat weekly until trip ends" toggle on the New Reminder sheet.
    repeatWeekly: { type: Boolean, default: false },
    // Where the person who set it is, for moving a monthly one on a month.
    tz: { type: String, default: null },
    // Off for everybody. A member silencing it for themselves is `mutedBy`.
    enabled: { type: Boolean, default: true },
    // Ionicons name, so the list can show the flight/train/hotel glyphs.
    icon: { type: String, trim: true, default: 'alarm-outline' },
    task: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Made with Tell Daizo, from the phone or the watch ("Set by Rishi 🎙 from
    // his watch"). Null for everything made on a screen.
    via: { type: String, enum: ['phone', 'watch', null], default: null },
    // Members who switched this reminder off on their own phone.
    mutedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // Members whose phone has confirmed the alarm is set for `remindAt`. The
    // rest get a plain push at the time instead (see reminderSweep.service).
    armedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    // When the server dealt with the current `remindAt`. Null means still to
    // come; a weekly reminder goes back to null as it moves on a week.
    firedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

reminderSchema.index({ group: 1, remindAt: 1 });
// Someone's own reminders (reminder.service.js visibleTo, used by the app's
// reminder list and Home). Without it that $or read every reminder there is.
reminderSchema.index({ createdBy: 1, scope: 1 });
// The sweep's query: what is due and not yet dealt with.
reminderSchema.index({ firedAt: 1, remindAt: 1 });

reminderSchema.pre('validate', function personalIsPrivate(next) {
  if (!this.group) this.scope = 'me';
  if (this.scope === 'me') this.audience = 'me';
  else if (this.audience !== 'assignees' && this.audience !== 'people') this.audience = 'everyone';
  if (this.audience !== 'people' && this.people?.length) this.people = [];
  next();
});

module.exports = mongoose.model('Reminder', reminderSchema);
