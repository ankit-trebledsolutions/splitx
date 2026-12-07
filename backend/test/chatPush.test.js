require('../testkit/safeEnv');

/**
 * Who hears about a new chat message, with nothing sent: everyone in the group
 * but the sender, those who muted it, and anyone reading the chat right now.
 * Each gets their own push: it carries a key for their notification's buttons
 * that only works for them, in this one chat.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const Group = require('../src/models/Group');
const pushService = require('../src/services/push.service');
const realtime = require('../src/realtime/socket');
const messageService = require('../src/services/message.service');
const chatActionToken = require('../src/utils/chatActionToken');

const ASHA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const BEN = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const CARA = 'cccccccccccccccccccccccc';
const DEV = 'dddddddddddddddddddddddd';

const trip = (fields = {}) =>
  new Group({ name: 'Tokyo Trip', createdBy: ASHA, members: [ASHA, BEN, CARA, DEV], ...fields });

const stub = (t, viewing = []) => {
  const pushes = [];
  t.mock.method(pushService, 'sendToEachUser', async (userIds, contentFor) => {
    const to = userIds.map(String);
    pushes.push({ to, message: contentFor(to[0]), contentFor });
  });
  t.mock.method(realtime, 'isViewingGroup', (userId) => viewing.includes(String(userId)));
  return pushes;
};

const message = (fields = {}) => ({
  _id: 'eeeeeeeeeeeeeeeeeeeeeeee',
  createdAt: new Date('2026-12-07T10:00:00Z'),
  type: 'text',
  text: 'Dinner at 8?',
  sender: { _id: ASHA, name: 'Asha' },
  ...fields,
});

test('a chat message is pushed to the others, with reply buttons', (t) => {
  const pushes = stub(t);
  const group = trip();
  messageService.notifyChat(group, message());

  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0].to, [BEN, CARA, DEV]);
  assert.equal(pushes[0].message.title, 'Tokyo Trip');
  assert.equal(pushes[0].message.body, 'Asha: Dinner at 8?');
  assert.equal(pushes[0].message.categoryId, 'chat-message');
  const { actionToken, ...data } = pushes[0].message.data;
  assert.deepEqual(data, {
    type: 'chat',
    groupId: String(group._id),
    groupName: 'Tokyo Trip',
    messageId: 'eeeeeeeeeeeeeeeeeeeeeeee',
    chatKey: `g:${group._id}`,
    senderId: ASHA,
    senderName: 'Asha',
    kind: 'text',
    line: 'Dinner at 8?',
    sentAt: '2026-12-07T10:00:00.000Z',
  });
  // The key is Ben's, for this group only, and is no session.
  const key = chatActionToken.verify(actionToken);
  assert.equal(key.sub, BEN);
  assert.equal(key.kind, 'chat');
  assert.equal(key.target, String(group._id));
  assert.equal(key.purpose, 'chat-action');
});

test("each person's push carries their own key", (t) => {
  const pushes = stub(t);
  messageService.notifyChat(trip(), message());
  const forCara = pushes[0].contentFor(CARA).data.actionToken;
  const forDev = pushes[0].contentFor(DEV).data.actionToken;
  assert.equal(chatActionToken.verify(forCara).sub, CARA);
  assert.equal(chatActionToken.verify(forDev).sub, DEV);
});

test('not to someone who muted the group, nor to someone reading the chat', (t) => {
  const pushes = stub(t, [CARA]);
  messageService.notifyChat(trip({ mutedBy: [BEN] }), message());
  assert.deepEqual(pushes[0].to, [DEV]);
});

test('nobody left to tell: nothing is sent', (t) => {
  const pushes = stub(t, [BEN, CARA, DEV]);
  messageService.notifyChat(trip(), message());
  assert.equal(pushes.length, 0);
});

test('a message without words says what it is', (t) => {
  const pushes = stub(t);
  messageService.notifyChat(trip(), message({ type: 'image', text: '' }));
  messageService.notifyChat(trip(), message({ type: 'file', text: '', attachment: { mimeType: 'video/mp4' } }));
  assert.match(pushes[0].message.body, /^Asha: .*Photo$/u);
  assert.match(pushes[1].message.body, /^Asha: .*Video$/u);
});

test('photos and videos are marked as such, so a phone can fold them into "3 photos"', (t) => {
  const pushes = stub(t);
  messageService.notifyChat(trip(), message({ type: 'image', text: '' }));
  messageService.notifyChat(trip(), message({ type: 'image', text: 'At the beach' }));
  messageService.notifyChat(trip(), message({ type: 'file', text: '', attachment: { mimeType: 'video/mp4' } }));
  const [photo, captioned, video] = pushes.map((p) => p.message.data);
  assert.equal(photo.kind, 'image');
  assert.match(photo.line, /Photo$/u);
  assert.equal(captioned.kind, 'image');
  assert.match(captioned.line, /^\u{1F4F7} At the beach$/u);
  assert.equal(video.kind, 'video');
  assert.match(video.line, /Video$/u);
});

test('a wrong or foreign key is not a chat-action key', () => {
  const jwt = require('jsonwebtoken');
  assert.equal(chatActionToken.verify('nonsense'), null);
  assert.equal(chatActionToken.verify(jwt.sign({ sub: BEN }, env.jwtSecret)), null);
  assert.equal(
    chatActionToken.verify(jwt.sign({ sub: BEN, purpose: 'chat-action', kind: 'chat', target: 'x' }, env.jwtSecret)),
    null
  );
  assert.equal(
    chatActionToken.verify(jwt.sign({ sub: BEN, purpose: 'chat-action', kind: 'chat', target: ASHA }, 'other-secret')),
    null
  );
});
