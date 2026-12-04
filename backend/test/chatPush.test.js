require('../testkit/safeEnv');

/**
 * Who hears about a new chat message, with nothing sent: everyone in the group
 * but the sender, those who muted it, and anyone reading the chat right now.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const Group = require('../src/models/Group');
const pushService = require('../src/services/push.service');
const realtime = require('../src/realtime/socket');
const messageService = require('../src/services/message.service');

const ASHA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const BEN = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const CARA = 'cccccccccccccccccccccccc';
const DEV = 'dddddddddddddddddddddddd';

const trip = (fields = {}) =>
  new Group({ name: 'Tokyo Trip', createdBy: ASHA, members: [ASHA, BEN, CARA, DEV], ...fields });

const stub = (t, viewing = []) => {
  const pushes = [];
  t.mock.method(pushService, 'sendToUsers', async (userIds, message) => {
    pushes.push({ to: userIds.map(String), message });
  });
  t.mock.method(realtime, 'isViewingGroup', (userId) => viewing.includes(String(userId)));
  return pushes;
};

const message = (fields = {}) => ({
  _id: 'eeeeeeeeeeeeeeeeeeeeeeee',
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
  assert.deepEqual(pushes[0].message.data, {
    type: 'chat',
    groupId: String(group._id),
    groupName: 'Tokyo Trip',
    messageId: 'eeeeeeeeeeeeeeeeeeeeeeee',
  });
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
