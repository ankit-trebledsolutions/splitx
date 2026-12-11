require('../testkit/safeEnv');

/**
 * WhatsApp-style chat extras: ticks (sent / delivered / read), Message info,
 * emoji reactions and link preview cards.
 *
 * Needs MongoDB on 127.0.0.1:27017 for the database parts (skipped
 * otherwise). Nothing here reaches the internet: the web is a stand-in.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const env = require('../src/config/env');
require('../testkit/safeEnv').assertSafe(env);
const app = require('../src/app');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const Message = require('../src/models/Message');
const LinkPreview = require('../src/models/LinkPreview');
const pushService = require('../src/services/push.service');
const realtime = require('../src/realtime/socket');
const storage = require('../src/storage');
const receipts = require('../src/services/messageReceipts.service');
const messageService = require('../src/services/message.service');
const groupService = require('../src/services/group.service');
const linkPreview = require('../src/services/linkPreview.service');
const chatActionToken = require('../src/utils/chatActionToken');
const { findLinks, previewLinkOf } = require('../src/utils/links');
const { checkUrl, isPublicAddress, fetchSafe } = require('../src/utils/safeFetch');

const DB_URI = 'mongodb://127.0.0.1:27017/splix_test_chat_extras';
let db = false;
let server;
let base;

const sign = (userId) => jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: '1h' });

const call = async (method, url, userId, body) => {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(userId ? { Authorization: `Bearer ${sign(userId)}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

let n = 0;
const makeUser = (fields = {}) => {
  n += 1;
  return User.create({ name: `Person ${n}`, email: `extras${n}@example.test`, password: 'Passw0rd!x', emailVerified: true, ...fields });
};

const threeOf = async () => {
  const asha = await makeUser({ name: 'Asha' });
  const ben = await makeUser({ name: 'Ben' });
  const cara = await makeUser({ name: 'Cara' });
  const group = await Group.create({
    name: 'Goa trip',
    createdBy: asha._id,
    admin: asha._id,
    members: [asha._id, ben._id, cara._id],
  });
  return { asha, ben, cara, group };
};

// Live events and pushes, caught instead of sent.
let events;
let pushes;
const saved = {};
const stub = () => {
  events = [];
  pushes = [];
  saved.emitToGroup = realtime.emitToGroup;
  saved.emitToUser = realtime.emitToUser;
  saved.isOnline = realtime.isOnline;
  saved.isViewingGroup = realtime.isViewingGroup;
  saved.sendToUsers = pushService.sendToUsers;
  saved.sendToEachUser = pushService.sendToEachUser;
  saved.fetch = linkPreview.outside.fetch;
  saved.upload = storage.upload;
  realtime.emitToGroup = (to, event, payload) => events.push({ to: String(to), event, payload });
  realtime.emitToUser = (to, event, payload) => events.push({ to: String(to), event, payload, user: true });
  realtime.isOnline = () => false;
  realtime.isViewingGroup = () => false;
  pushService.sendToUsers = async (to, content) => pushes.push({ to: to.map(String), content });
  pushService.sendToEachUser = async () => {};
};
const unstub = () => {
  Object.assign(realtime, {
    emitToGroup: saved.emitToGroup,
    emitToUser: saved.emitToUser,
    isOnline: saved.isOnline,
    isViewingGroup: saved.isViewingGroup,
  });
  pushService.sendToUsers = saved.sendToUsers;
  pushService.sendToEachUser = saved.sendToEachUser;
  linkPreview.outside.fetch = saved.fetch;
  storage.upload = saved.upload;
};

const withDb = (name, run) =>
  test(name, async (t) => {
    if (!db) {
      t.skip('no MongoDB on 127.0.0.1:27017');
      return;
    }
    stub();
    try {
      await run(t);
    } finally {
      unstub();
    }
  });

const receiptEvents = (userId) =>
  events.filter((e) => e.event === 'message:receipts' && e.to === String(userId)).flatMap((e) => e.payload.receipts);

const feedOf = async (groupId, userId) => (await call('GET', `/api/v1/groups/${groupId}/messages`, userId)).body.data.messages;

test.before(async () => {
  try {
    await mongoose.connect(DB_URI, { serverSelectionTimeoutMS: 2000 });
    await mongoose.connection.dropDatabase();
    await Promise.all([Message.syncIndexes(), LinkPreview.syncIndexes()]);
    db = true;
  } catch (err) {
    console.log(`chatExtras database tests skipped: no MongoDB at ${DB_URI} (${err.message})`);
  }
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server?.close();
  if (db) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

// ---- Ticks ----------------------------------------------------------------

withDb('A new message is one grey tick until it reaches everyone, then two grey, then blue', async () => {
  const { asha, ben, cara, group } = await threeOf();
  const sent = await call('POST', `/api/v1/groups/${group._id}/messages`, asha._id, { text: 'Dinner at 8?' });
  assert.equal(sent.status, 201);
  const id = sent.body.data.message._id;
  assert.equal(sent.body.data.message.receipt, 'sent');
  // Who is waited on is not sent to every member.
  for (const hidden of ['pendingFor', 'unreadFor', 'readBy', 'deliveries', 'reads']) {
    assert.equal(sent.body.data.message[hidden], undefined, hidden);
  }

  // Ben's app loads the chat: on his phone. Cara still waited on: one tick.
  await feedOf(group._id, ben._id);
  assert.equal(receipts.receiptOf(await Message.findById(id).lean()), 'sent');
  assert.deepEqual(receiptEvents(asha._id), []);

  // Cara's phone shows the notification (Android tells the server).
  const token = chatActionToken.sign(String(cara._id), 'chat', String(group._id));
  const pressed = await fetch(`${base}/api/v1/notifications/chat-action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'delivered' }),
  });
  assert.equal(pressed.status, 200);
  assert.deepEqual(receiptEvents(asha._id), [{ _id: id, receipt: 'delivered' }]);

  // Ben opens the chat (socket chat:open does this), Cara marks it read.
  await receipts.readGroup(ben._id, group._id);
  assert.equal(receiptEvents(asha._id).length, 1);
  await call('POST', `/api/v1/groups/${group._id}/messages/read`, cara._id);
  assert.deepEqual(receiptEvents(asha._id).at(-1), { _id: id, receipt: 'read' });

  const feed = await feedOf(group._id, asha._id);
  assert.equal(feed.find((m) => m._id === id).receipt, 'read');
});

withDb('Members online or looking at the chat when it is sent count at once', async () => {
  const { asha, ben, cara, group } = await threeOf();
  realtime.isOnline = (id) => String(id) === String(ben._id);
  realtime.isViewingGroup = (id) => String(id) === String(cara._id);
  const message = await messageService.sendMessage(asha._id, group._id, 'Here!');
  const row = await Message.findById(message._id).select('+deliveries +reads').lean();
  assert.deepEqual(row.pendingFor, []);
  assert.deepEqual(row.unreadFor.map(String), [String(ben._id)]);
  assert.equal(row.deliveries.length, 2);
  assert.deepEqual(row.reads.map((r) => String(r.user)), [String(cara._id)]);
  assert.equal(receipts.receiptOf(row), 'delivered');
});

withDb('Connecting delivers everything waiting, in every group, and nothing twice', async () => {
  const { asha, ben, group } = await threeOf();
  const other = await Group.create({ name: 'Flat', createdBy: asha._id, admin: asha._id, members: [asha._id, ben._id] });
  const first = await messageService.sendMessage(asha._id, group._id, 'one');
  const second = await messageService.sendMessage(asha._id, other._id, 'two');
  await Promise.all([receipts.deliverAll(ben._id), receipts.deliverAll(ben._id)]);
  const rows = await Message.find({ _id: { $in: [first._id, second._id] } }).select('+deliveries').lean();
  for (const row of rows) {
    assert.ok(!row.pendingFor.map(String).includes(String(ben._id)));
    assert.equal(row.deliveries.filter((d) => String(d.user) === String(ben._id)).length, 1);
  }
  // Only Ben was waited on in the flat group: its message is delivered now.
  // (Both connections may say so; the app takes the news twice the same way.)
  const news = receiptEvents(asha._id).filter((r) => r._id === String(second._id));
  assert.ok(news.length >= 1);
  assert.ok(news.every((r) => r.receipt === 'delivered'));
});

withDb('Cards posted by someone get ticks; system lines and old messages do not', async () => {
  const { asha, group } = await threeOf();
  const card = await messageService.postActivity({ groupId: group._id, senderId: asha._id, type: 'text', text: 'card' });
  assert.equal(card.toJSON().receipt, 'sent');
  const line = await messageService.postSystem(group._id, 'Ben joined');
  assert.equal(line.toJSON().receipt, undefined);
  const old = await Message.create({ group: group._id, sender: asha._id, type: 'text', text: 'from last year' });
  assert.equal(old.toJSON().receipt, undefined);
});

withDb('Someone leaving stops being waited on, which can turn the ticks blue', async () => {
  const { asha, ben, cara, group } = await threeOf();
  const message = await messageService.sendMessage(asha._id, group._id, 'bye?');
  await receipts.readGroup(ben._id, group._id);
  await groupService.leaveGroup(group._id, cara._id);
  const row = await Message.findById(message._id).lean();
  assert.equal(receipts.receiptOf(row), 'read');
  assert.deepEqual(receiptEvents(asha._id).at(-1), { _id: String(message._id), receipt: 'read' });
});

withDb('Message info: the sender sees who read it, who has it, and who it has not reached', async () => {
  const { asha, ben, cara, group } = await threeOf();
  const message = await messageService.sendMessage(asha._id, group._id, 'Who is coming?');
  await receipts.readGroup(ben._id, group._id);

  const info = await call('GET', `/api/v1/groups/${group._id}/messages/${message._id}/info`, asha._id);
  assert.equal(info.status, 200);
  const data = info.body.data;
  assert.equal(data.receipt, 'sent');
  assert.equal(data.recorded, true);
  assert.deepEqual(data.read.map((r) => r.user.name), ['Ben']);
  assert.ok(data.read[0].at);
  assert.deepEqual(data.delivered, []);
  assert.deepEqual(data.waiting.map((w) => w.user.name), ['Cara']);

  await receipts.deliverAll(cara._id);
  const later = (await call('GET', `/api/v1/groups/${group._id}/messages/${message._id}/info`, asha._id)).body.data;
  assert.deepEqual(later.delivered.map((d) => d.user.name), ['Cara']);
  assert.deepEqual(later.waiting, []);

  // Only the sender.
  const notMine = await call('GET', `/api/v1/groups/${group._id}/messages/${message._id}/info`, ben._id);
  assert.equal(notMine.status, 403);
  const outsider = await makeUser();
  assert.equal((await call('GET', `/api/v1/groups/${group._id}/messages/${message._id}/info`, outsider._id)).status, 403);
  void cara;
});

withDb('Message info on a message from before ticks says nothing was recorded', async () => {
  const { asha, group } = await threeOf();
  const old = await Message.create({ group: group._id, sender: asha._id, type: 'text', text: 'old' });
  const info = await call('GET', `/api/v1/groups/${group._id}/messages/${old._id}/info`, asha._id);
  assert.equal(info.status, 200);
  assert.equal(info.body.data.recorded, false);
});

// ---- Reactions --------------------------------------------------------------

withDb('One reaction per person: set, replace, take away; the sender is told', async () => {
  const { asha, ben, cara, group } = await threeOf();
  const message = await messageService.sendMessage(asha._id, group._id, 'Beach tomorrow?');
  const url = `/api/v1/groups/${group._id}/messages/${message._id}/reaction`;

  const first = await call('PUT', url, ben._id, { emoji: '👍' });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.data.message.reactions.map((r) => [r.user.name, r.emoji]), [['Ben', '👍']]);
  assert.ok(events.some((e) => e.event === 'message:updated' && String(e.payload.message._id) === String(message._id)));
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0].to, [String(asha._id)]);
  assert.match(pushes[0].content.body, /^Ben reacted 👍 to "Beach tomorrow\?"$/);

  await call('PUT', url, cara._id, { emoji: '👍🏽' });
  const replaced = await call('PUT', url, ben._id, { emoji: '❤️' });
  assert.deepEqual(
    replaced.body.data.message.reactions.map((r) => [r.user.name, r.emoji]),
    [['Cara', '👍🏽'], ['Ben', '❤️']]
  );

  const removed = await call('DELETE', url, ben._id);
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body.data.message.reactions.map((r) => r.user.name), ['Cara']);

  // Reacting to your own message tells nobody.
  pushes.length = 0;
  await call('PUT', url, asha._id, { emoji: '😂' });
  assert.equal(pushes.length, 0);
});

withDb('Reactions must be one emoji, on a message someone wrote', async () => {
  const { asha, ben, group } = await threeOf();
  const message = await messageService.sendMessage(asha._id, group._id, 'Hi');
  const url = `/api/v1/groups/${group._id}/messages/${message._id}/reaction`;
  for (const emoji of ['ok', '👍👍', '👍 ', '$set', 'a👍']) {
    assert.equal((await call('PUT', url, ben._id, { emoji })).status, 400, emoji);
  }
  for (const emoji of ['🇮🇳', '👨‍👩‍👧', '❤️', '🙏🏻']) {
    assert.equal((await call('PUT', url, ben._id, { emoji })).status, 200, emoji);
  }
  const line = await messageService.postSystem(group._id, 'Ben joined');
  assert.equal((await call('PUT', `/api/v1/groups/${group._id}/messages/${line._id}/reaction`, ben._id, { emoji: '👍' })).status, 400);

  // Delete for everyone takes the reactions with it, and then nobody can react.
  await call('DELETE', `/api/v1/groups/${group._id}/messages/${message._id}`, asha._id);
  const gone = await Message.findById(message._id).lean();
  assert.equal(gone.reactions, undefined);
  assert.equal((await call('PUT', url, ben._id, { emoji: '👍' })).status, 400);

  const outsider = await makeUser();
  const other = await messageService.sendMessage(asha._id, group._id, 'Hi again');
  assert.equal(
    (await call('PUT', `/api/v1/groups/${group._id}/messages/${other._id}/reaction`, outsider._id, { emoji: '👍' })).status,
    403
  );
});

// ---- Links --------------------------------------------------------------------

test('Links are found as the app underlines them', () => {
  const found = (text) => findLinks(text).map((l) => l.url);
  assert.deepEqual(found('see https://example.com/a?b=1.'), ['https://example.com/a?b=1']);
  assert.deepEqual(found('(www.goa.gov.in/visa), then'), ['https://www.goa.gov.in/visa']);
  assert.deepEqual(found('book at daizo.in now'), ['https://daizo.in']);
  assert.deepEqual(found('https://en.wikipedia.org/wiki/Goa_(state)'), ['https://en.wikipedia.org/wiki/Goa_(state)']);
  assert.deepEqual(found('mail me at asha@example.com'), []);
  assert.deepEqual(found('file.txt and 10.5 km'), []);
  assert.equal(previewLinkOf('https://media.giphy.com/media/abc123/200w_d.gif#w=200&h=150'), null);
  assert.equal(previewLinkOf('look youtu.be/dQw4w9WgXcQ and https://x.com'), 'https://youtu.be/dQw4w9WgXcQ');
});

test('Only public web addresses can be fetched', async () => {
  for (const url of [
    'http://127.0.0.1/',
    'http://10.0.0.5/',
    'http://169.254.169.254/latest/meta-data',
    'http://192.168.1.1/',
    'http://[::1]/',
    'http://[fd00::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://2130706433/',
    'http://localhost/',
    'http://api.localhost/',
    'https://example.com:8443/',
    'ftp://example.com/',
    'http://user:pass@example.com/',
    'file:///etc/passwd',
  ]) {
    assert.throws(() => checkUrl(url), undefined, url);
  }
  assert.doesNotThrow(() => checkUrl('https://example.com/page'));
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  assert.equal(isPublicAddress('100.64.1.1'), false);
  assert.equal(isPublicAddress('fe80::1'), false);
  // A name that leads to this machine is refused at the lookup, before connecting.
  await assert.rejects(fetchSafe('http://localtest.me/'), (err) => ['BLOCKED_ADDRESS', 'ENOTFOUND', 'EAI_AGAIN'].includes(err.code));
});

test('A page describes itself with Open Graph tags, entities and all', () => {
  const page = readPageOf(`<!doctype html><html><head>
    <meta charset="utf-8"><title>Fallback</title>
    <meta property="og:title" content="Baga Beach &amp; Shacks">
    <meta name="description" content='Sun, sand &#8211; and seafood'>
    <meta property="og:site_name" content="Goa Tourism">
    <meta property="og:image" content="/img/baga.jpg">
  </head><body><meta property="og:title" content="not this"></body></html>`);
  assert.deepEqual(page, {
    title: 'Baga Beach & Shacks',
    description: 'Sun, sand – and seafood',
    siteName: 'Goa Tourism',
    image: 'https://goa.example/img/baga.jpg',
  });
  assert.equal(linkPreview.youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10'), 'dQw4w9WgXcQ');
  assert.equal(linkPreview.youtubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(linkPreview.youtubeId('https://m.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(linkPreview.youtubeId('https://www.youtube.com/@someone'), null);
});
const readPageOf = (html) => linkPreview.readPage(html, 'https://goa.example/beaches/baga');

// A stand-in web: pages and pictures by address, and a count of fetches.
let picture;
const fakeWeb = (pages) => {
  const asked = [];
  linkPreview.outside.fetch = async (url) => {
    asked.push(url);
    const page = pages[url];
    if (!page) {
      const err = new Error('not found');
      err.code = 'BAD_STATUS';
      throw err;
    }
    return { url, contentType: page.type, body: Buffer.isBuffer(page.body) ? page.body : Buffer.from(page.body) };
  };
  storage.upload = async (file, { folder }) => ({ url: `/media/${folder}/fake-${asked.length}.jpg`, thumbUrl: '', key: 'k', provider: 'local', size: file.size });
  return asked;
};

withDb('GET /links/preview reads the page once, keeps it, and stores its picture as ours', async () => {
  const { asha } = await threeOf();
  picture ??= await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#2b8' } }).png().toBuffer();
  const asked = fakeWeb({
    'https://goa.example/baga': {
      type: 'text/html; charset=utf-8',
      body: '<head><meta property="og:title" content="Baga Beach"><meta property="og:image" content="https://cdn.goa.example/baga.png"></head>',
    },
    'https://cdn.goa.example/baga.png': { type: 'image/png', body: picture },
  });

  const first = await call('GET', `/api/v1/links/preview?url=${encodeURIComponent('goa.example/baga#beach')}`, asha._id);
  assert.equal(first.status, 200);
  const card = first.body.data.preview;
  assert.equal(card.title, 'Baga Beach');
  assert.equal(card.siteName, 'goa.example');
  assert.match(card.image, /^\/media\/splix\/link-previews\//);
  assert.equal(card.imageWidth, 600);
  assert.equal(card.imageHeight, 315);
  assert.equal(asked.length, 2);

  const again = await call('GET', `/api/v1/links/preview?url=${encodeURIComponent('https://goa.example/baga')}`, asha._id);
  assert.deepEqual(again.body.data.preview, card);
  assert.equal(asked.length, 2, 'served from what was kept');

  const kept = await LinkPreview.findOne({ url: 'https://goa.example/baga' }).lean();
  assert.ok(kept.expiresAt - Date.now() > 6.9 * 24 * 3600 * 1000);

  // Nothing usable: null, remembered for an hour only.
  const dead = await call('GET', `/api/v1/links/preview?url=${encodeURIComponent('https://gone.example/')}`, asha._id);
  assert.equal(dead.body.data.preview, null);
  const deadRow = await LinkPreview.findOne({ url: 'https://gone.example/' }).lean();
  assert.equal(deadRow.ok, false);
  assert.ok(deadRow.expiresAt - Date.now() <= 3600 * 1000);

  // Not a public web address, or no session.
  assert.equal((await call('GET', `/api/v1/links/preview?url=${encodeURIComponent('http://127.0.0.1:27017/')}`, asha._id)).status, 400);
  assert.equal((await call('GET', `/api/v1/links/preview?url=x`)).status, 401);
});

withDb('YouTube: the oEmbed title and channel, and the thumbnail cut to 16:9', async () => {
  const { asha } = await threeOf();
  picture ??= await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#2b8' } }).png().toBuffer();
  const asked = fakeWeb({
    'https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ': {
      type: 'application/json',
      body: JSON.stringify({ title: 'Goa in 4K', author_name: 'Travel Asha' }),
    },
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg': { type: 'image/jpeg', body: picture },
  });
  const card = await linkPreview.getPreview('https://youtu.be/dQw4w9WgXcQ?si=abc');
  assert.equal(card.kind, 'youtube');
  assert.equal(card.title, 'Goa in 4K');
  assert.equal(card.description, 'Travel Asha');
  assert.equal(card.siteName, 'YouTube');
  assert.deepEqual([card.imageWidth, card.imageHeight], [480, 270]);
  assert.equal(asked.length, 2);
  void asha;
});

withDb('A sent message with a link gets its card a moment later; a GIF never does', async () => {
  const { asha, group } = await threeOf();
  fakeWeb({
    'https://goa.example/fort': {
      type: 'text/html',
      body: '<head><title>Aguada Fort</title></head>',
    },
  });
  const message = await messageService.sendMessage(asha._id, group._id, 'Fort tomorrow: https://goa.example/fort');
  for (let i = 0; i < 50 && !events.some((e) => e.event === 'message:updated'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const updated = events.find((e) => e.event === 'message:updated');
  assert.ok(updated, 'the open chats get the card');
  assert.equal(updated.payload.message.linkPreview.title, 'Aguada Fort');
  assert.equal(updated.payload.message.linkPreview.siteName, 'goa.example');
  assert.equal((await Message.findById(message._id).lean()).linkPreview.title, 'Aguada Fort');

  events.length = 0;
  const gif = await messageService.sendMessage(asha._id, group._id, 'https://media.giphy.com/media/abc123/200w_d.gif#w=200&h=150');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(events.filter((e) => e.event === 'message:updated').length, 0);
  assert.equal((await Message.findById(gif._id).lean()).linkPreview, undefined);

  // A page with nothing to show: saved without a card, nobody told.
  const plain = await messageService.sendMessage(asha._id, group._id, 'see https://nothing.example/');
  for (let i = 0; i < 50 && !(await Message.findById(plain._id).lean()).linkPreview; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.deepEqual((await Message.findById(plain._id).lean()).linkPreview.title, '');
  assert.equal(events.filter((e) => e.event === 'message:updated').length, 0);
});
