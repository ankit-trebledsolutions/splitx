const mongoose = require('mongoose');
const { DEFAULT_LIST, STAGES, timerRunning } = require('../utils/taskRules');

const taskSchema = new mongoose.Schema(
  {
    // Null for a personal ("Just me") task, which belongs to `owner` alone:
    // no group, no assignees, nobody else ever sees it (spec 3.7).
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Group',
      default: null,
      index: true,
    },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    priority: { type: String, enum: ['high', 'med', 'low'], default: 'med' },
    assignees: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    dueAt: { type: Date, default: null },
    status: { type: String, enum: ['open', 'done'], default: 'open' },
    completedAt: { type: Date, default: null },
    // Who marked it done: not necessarily an assignee. Cleared when reopened.
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // Which tab of the group's Tasks screen it is on ("grocery", "chore"...).
    // A free string, like the group's own `lists`. Tasks from before lists
    // existed have none and read as the plain list.
    list: { type: String, trim: true, lowercase: true, maxlength: 30, default: DEFAULT_LIST },
    // Free text: "2 kg", "1 dozen". Mostly groceries.
    quantity: { type: String, trim: true, maxlength: 60, default: '' },
    // A sub-group inside a list: the aisle for groceries, shared or personal
    // for packing.
    section: { type: String, trim: true, lowercase: true, maxlength: 40, default: '' },
    // The board column of a work card. Null for a task that is on no board.
    // 'done' here and status 'done' always go together (see task.service).
    stage: { type: String, enum: [...STAGES, null], default: null },
    // "I'll bring it" on a trip item. Not an assignee: anyone may claim.
    claimedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    claimedAt: { type: Date, default: null },
    // Bills: the amount in rupees. Shown, never added up or split.
    amount: { type: Number, min: 0, default: null },
    // What the creator picked under "Make sure it gets done":
    //   { kind: 'reminder', reminderId } | { kind: 'timer', minutes } | null
    alert: {
      type: new mongoose.Schema(
        {
          kind: { type: String, enum: ['reminder', 'timer'], required: true },
          reminderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Reminder' },
          minutes: { type: Number, min: 1, max: 600 },
        },
        { _id: false }
      ),
      default: null,
    },
    // Someone has a timer running on this task right now. The countdown is on
    // their phone; this only lets the group see "Aman is working on this".
    activeTimer: {
      type: new mongoose.Schema(
        {
          userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
          startedAt: { type: Date, required: true },
          minutes: { type: Number, min: 1, max: 600, required: true },
        },
        { _id: false }
      ),
      default: null,
    },
    // Comes back when done: the next one is made with its due date moved on
    // a day, a week or a month (task.service nextOfRepeating).
    repeat: { type: String, enum: ['daily', 'weekly', 'monthly', null], default: null },
    // On a task made by a repeat: the first task of the series.
    repeatOf: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    // On a done repeating task: the one made after it, so ticking it again
    // after unticking does not make a second.
    repeatNext: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    subtasks: [
      {
        title: { type: String, required: true, trim: true, maxlength: 200 },
        done: { type: Boolean, default: false },
      },
    ],
    links: [
      {
        title: { type: String, trim: true, maxlength: 120, default: '' },
        url: { type: String, required: true, trim: true, maxlength: 500 },
      },
    ],
    // Set when the task was auto-detected from a chat message, so the sheet can
    // show "Mentioned by Sam L. — 'Do not forget to book tickets'".
    source: {
      message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
      user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      text: { type: String, trim: true, maxlength: 2000, default: '' },
      at: { type: Date, default: null },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Made with Tell Daizo, from the phone or the watch ("Set by Rishi 🎙 from
    // his watch"). Null for everything made on a screen.
    via: { type: String, enum: ['phone', 'watch', null], default: null },
  },
  { timestamps: true }
);

// My Day: what is due in someone's groups, oldest first.
taskSchema.index({ group: 1, dueAt: 1 });
// My Day and "my tasks": someone's personal tasks by due date.
taskSchema.index({ owner: 1, dueAt: 1 });

// A task is either a group's or someone's own, never neither.
taskSchema.pre('validate', function groupOrOwner(next) {
  if (!this.group && !this.owner) this.invalidate('group', 'A task belongs to a group or to its owner');
  next();
});

// A timer whose phone never said "stopped" is not shown for ever.
taskSchema.set('toJSON', {
  transform(_doc, ret) {
    if (ret.activeTimer && !timerRunning(ret.activeTimer)) ret.activeTimer = null;
    return ret;
  },
});

module.exports = mongoose.model('Task', taskSchema);
