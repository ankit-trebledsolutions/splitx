require('../testkit/safeEnv');

/**
 * End-to-end smoke test of finding people, adding them to a group, invites
 * that wait for someone who signs up, and Sign in with Apple's account rules:
 * the real Express app over HTTP and a throwaway local database. Pushes and
 * socket events are recorded instead of sent, and Apple's token check is
 * replaced (its own test is test/appleSignIn.test.js), so nothing real is
 * touched (see testkit/safeEnv.js).
 *
 *   npm run smoke:invites                     needs a local mongod on 27017
 *   SMOKE_EXAMPLES_OUT=C:/some/file.json npm run smoke:invites
 *
 * The database is named splix_invites_smoke_<timestamp> and dropped at the end.
 * Exits 0 only when every case passes.
 */
const assert = require('node:assert/strict');
const fs = require('fs');

const DB_PREFIX = 'splix_invites_smoke_';
const MONGO_BASE = (process.env.SMOKE_MONGO_BASE || 'mongodb://127.0.0.1:27017').replace(/\/+$/, '');
const EXAMPLES_OUT = process.env.SMOKE_EXAMPLES_OUT || '';
const print = console.log.bind(console);

let dropThrowawayDatabase = async () => {};

const main = async () => {
  process.env.MONGODB_URI = `${MONGO_BASE}/${DB_PREFIX}${Date.now()}`;

  const env = require('../src/config/env');
  require('../testkit/safeEnv').assertSafe(env);

  const mongoose = require('mongoose');
  const jwt = require('jsonwebtoken');
  const app = require('../src/app');
  const connectDB = require('../src/config/db');
  const realtime = require('../src/realtime/socket');
  const pushService = require('../src/services/push.service');
  const appleSignIn = require('../src/services/appleSignIn.service');
  const User = require('../src/models/User');
  const Group = require('../src/models/Group');
  const PendingInvite = require('../src/models/PendingInvite');
  const Notification = require('../src/models/Notification');

  await connectDB();
  const dbName = mongoose.connection.name;
  dropThrowawayDatabase = async () => {
    assert.ok(dbName.startsWith(DB_PREFIX), `refusing to drop "${dbName}"`);
    await mongoose.connection.dropDatabase();
  };
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));

  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;

  const events = [];
  realtime.emitToGroup = (groupId, event, payload) => events.push({ room: `group:${groupId}`, event, payload });
  realtime.emitToUser = (userId, event, payload) => events.push({ room: `user:${userId}`, event, payload });
  realtime.disconnectUser = () => {};
  const pushes = [];
  pushService.sendToUsers = async (userIds, message, options = {}) => {
    if (!userIds.length || options.silent) return;
    pushes.push({ to: userIds.map(String).sort(), message });
  };

  // Apple's answer for a token, by the token's text.
  const appleTokens = new Map();
  appleSignIn.verifyIdentityToken = async (token) => {
    if (!appleTokens.has(token)) throw new Error('not genuine');
    return appleTokens.get(token);
  };

  let userCount = 0;
  const makeUser = (name, fields = {}) => {
    userCount += 1;
    return User.create({ name, email: `smoke${userCount}@example.test`, googleId: `smoke-${userCount}`, emailVerified: true, ...fields });
  };
  const id = (doc) => String(doc._id);

  const call = async (user, method, url, body) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: {
        ...(user ? { Authorization: `Bearer ${jwt.sign({ sub: id(user) }, env.jwtSecret)}` } : {}),
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, `expected HTTP ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body.data;
  };

  const examples = {};
  const results = [];
  let current = '';
  const section = (name) => {
    current = name;
    print(`\n${name}`);
  };
  const check = async (name, fn) => {
    try {
      await fn();
      results.push({ section: current, ok: true });
      print(`  ok    ${name}`);
    } catch (err) {
      results.push({ section: current, ok: false });
      print(`  FAIL  ${name}\n        ${err.message}`);
    }
  };

  // ---- Fixtures --------------------------------------------------------------

  const riya = await makeUser('Riya Shah', { username: 'riyashah4821', phone: '+91 98765 43210' });
  const kabir = await makeUser('Kabir Mehta', { username: 'kabir.m', phone: '098111 22233' });
  const meera = await makeUser('Meera Iyer', { username: 'meera_i' });
  const staff = await makeUser('Panel Admin', { username: 'riyaadmin', role: 'admin' });
  const blocked = await makeUser('Riya Blocked', { username: 'riyablocked', isActive: false });
  const flat = await Group.create({
    name: 'Flat 302',
    groupType: 'home',
    createdBy: riya._id,
    admin: riya._id,
    members: [riya._id],
  });

  // ---- Finding people --------------------------------------------------------

  section('Finding people');

  await check('search finds people by the start of their username, never myself, staff or suspended accounts', async () => {
    const { users } = ok(await call(kabir, 'GET', '/users/search?q=riya'));
    assert.deepEqual(users.map((u) => u.username), ['riyashah4821']);
    assert.deepEqual(Object.keys(users[0]).sort(), ['_id', 'avatar', 'name', 'username']);
    assert.deepEqual(ok(await call(riya, 'GET', '/users/search?q=riya')).users, []);
    assert.equal(ok(await call(riya, 'GET', '/users/search?q=%40KABIR')).users[0].username, 'kabir.m');
    examples.searchUsers = { request: 'GET /users/search?q=riya', response: { users } };
  });

  await check('one letter, or a pattern, finds nobody', async () => {
    assert.deepEqual(ok(await call(kabir, 'GET', '/users/search?q=r')).users, []);
    assert.deepEqual(ok(await call(kabir, 'GET', '/users/search?q=.*')).users, []);
  });

  await check('contacts are matched by the last ten digits of a number, or a verified email', async () => {
    const body = { phones: ['9876543210', '+91-98111-22233', '12345'], emails: [meera.email.toUpperCase(), 'nobody@example.test'] };
    const { matches } = ok(await call(riya, 'POST', '/users/contacts', body));
    // Riya's own number is hers: it is not a match.
    assert.deepEqual(
      matches.map((m) => [m.contact, m.user.username]).sort(),
      [
        ['+91-98111-22233', 'kabir.m'],
        [meera.email.toUpperCase(), 'meera_i'],
      ].sort()
    );
    assert.ok(!JSON.stringify(matches).includes('phoneKey'));
    examples.matchContacts = { request: { method: 'POST', url: '/users/contacts', body }, response: { matches } };
  });

  await check('a profile never shows the matching key', async () => {
    const me = ok(await call(kabir, 'GET', '/auth/me')).user;
    assert.equal(me.phoneKey, undefined);
    assert.equal(me.profileComplete, true);
    assert.equal((await User.findById(kabir._id).lean()).phoneKey, '9811122233');
  });

  // ---- Adding someone who is on the app --------------------------------------

  section('Adding a member');

  await check('a member adds someone directly: they are in, told by push, and the others hear of it', async () => {
    pushes.length = 0;
    events.length = 0;
    const res = await call(riya, 'POST', `/groups/${id(flat)}/members`, { userId: id(kabir) });
    const { group } = ok(res, 201);
    assert.deepEqual(group.members.map((m) => m.name).sort(), ['Kabir Mehta', 'Riya Shah']);
    const toKabir = pushes.filter((p) => p.to.includes(id(kabir)));
    assert.equal(toKabir.length, 1);
    assert.equal(toKabir[0].message.title, 'You were added to "Flat 302"');
    assert.equal(toKabir[0].message.data.groupId, id(flat));
    assert.equal(await Notification.countDocuments({ user: kabir._id, group: flat._id }), 1);
    assert.ok(events.some((e) => e.event === 'group:changed'));
    examples.addMember = {
      request: { method: 'POST', url: '/groups/:groupId/members', body: { userId: id(kabir) } },
      response: res.body,
      pushToThem: toKabir[0].message,
    };
  });

  await check('adding them again is a 409, and an outsider cannot add anyone', async () => {
    assert.equal((await call(riya, 'POST', `/groups/${id(flat)}/members`, { userId: id(kabir) })).status, 409);
    assert.ok([403, 404].includes((await call(meera, 'POST', `/groups/${id(flat)}/members`, { userId: id(meera) })).status));
    assert.equal((await call(riya, 'POST', `/groups/${id(flat)}/members`, { userId: id(blocked) })).status, 404);
    assert.equal((await Group.findById(flat._id)).members.length, 2);
  });

  // ---- Invites that wait ------------------------------------------------------

  section('Pending invites');

  const NEW_PHONE = '+91 90000 11122';
  const NEW_EMAIL = 'tara.new@example.test';

  await check('inviting contacts says who is on the app already and remembers the rest', async () => {
    const body = {
      contacts: [
        { name: 'Tara', phone: NEW_PHONE },
        { name: 'Tara mail', email: NEW_EMAIL },
        { name: 'Meera', email: meera.email },
        { name: 'Kabir', phone: '9811122233' },
        { name: 'Junk', phone: '12' },
      ],
    };
    const res = await call(riya, 'POST', `/groups/${id(flat)}/invites`, body);
    const { results: answers } = ok(res);
    assert.deepEqual(answers.map((a) => a.status), ['invited', 'invited', 'on_app', 'member', 'invalid']);
    assert.equal(answers[2].user.username, 'meera_i');
    assert.equal(await PendingInvite.countDocuments({ group: flat._id, status: 'pending' }), 2);
    examples.inviteContacts = { request: { method: 'POST', url: '/groups/:groupId/invites', body }, response: res.body };
  });

  await check('inviting the same contact again renews the invite instead of adding another', async () => {
    ok(await call(kabir, 'POST', `/groups/${id(flat)}/invites`, { contacts: [{ phone: '090000-11122' }] }));
    const invites = await PendingInvite.find({ group: flat._id, phoneKey: '9000011122' });
    assert.equal(invites.length, 1);
    assert.equal(String(invites[0].invitedBy), id(kabir));
  });

  let tara;
  await check('someone who signs up with that number finds the invite waiting', async () => {
    tara = await makeUser('Tara Bose', { email: 'tara.other@example.test' });
    assert.deepEqual(ok(await call(tara, 'GET', '/invites')).invites, []);
    ok(await call(tara, 'PATCH', '/auth/me', { phone: '90000 11122' }));
    tara = await User.findById(tara._id);
    const res = await call(tara, 'GET', '/invites');
    const { invites } = ok(res);
    assert.equal(invites.length, 1);
    assert.deepEqual(invites[0].group, { _id: id(flat), name: 'Flat 302', groupType: 'home', memberCount: 2 });
    assert.equal(invites[0].invitedBy.name, 'Kabir Mehta');
    examples.pendingInvites = { request: 'GET /invites', response: res.body };
  });

  await check('an invite sent to an email waits for the verified owner of that address only', async () => {
    const unproven = await User.create({ name: 'Not Tara', email: NEW_EMAIL, password: 'password123', emailVerified: false });
    assert.deepEqual(ok(await call(unproven, 'GET', '/invites')).invites, []);
    await User.updateOne({ _id: unproven._id }, { $set: { emailVerified: true } });
    const proven = await User.findById(unproven._id);
    assert.equal(ok(await call(proven, 'GET', '/invites')).invites.length, 1);
    // Somebody else cannot take it by its id.
    const inviteId = ok(await call(proven, 'GET', '/invites')).invites[0]._id;
    assert.equal((await call(meera, 'POST', `/invites/${inviteId}/accept`)).status, 404);
    ok(await call(proven, 'DELETE', `/invites/${inviteId}`));
    assert.deepEqual(ok(await call(proven, 'GET', '/invites')).invites, []);
    assert.equal((await Group.findById(flat._id)).members.length, 2);
  });

  await check('Join puts them in the group, tells the inviter, and the invite is gone', async () => {
    pushes.length = 0;
    const inviteId = ok(await call(tara, 'GET', '/invites')).invites[0]._id;
    const res = await call(tara, 'POST', `/invites/${inviteId}/accept`);
    const { group } = ok(res);
    assert.equal(group.members.length, 3);
    assert.ok(pushes.some((p) => p.to.includes(id(kabir)) && p.message.title === 'Invite accepted'));
    assert.deepEqual(ok(await call(tara, 'GET', '/invites')).invites, []);
    assert.equal((await call(tara, 'POST', `/invites/${inviteId}/accept`)).status, 404);
    examples.acceptInvite = { request: 'POST /invites/:inviteId/accept', response: res.body };
  });

  await check('an invite to a group they joined another way is not offered', async () => {
    ok(await call(riya, 'POST', `/groups/${id(flat)}/invites`, { contacts: [{ phone: '+1 415 555 0100' }] }));
    const sam = await makeUser('Sam Lee', { phone: '4155550100' });
    assert.equal(ok(await call(sam, 'GET', '/invites')).invites.length, 1);
    ok(await call(sam, 'POST', '/groups/join', { inviteCode: (await Group.findById(flat._id)).inviteCode }));
    assert.deepEqual(ok(await call(sam, 'GET', '/invites')).invites, []);
  });

  // ---- Sign in with Apple ------------------------------------------------------

  section('Sign in with Apple');

  await check('a new person gets an account with the name the app passed, and no password', async () => {
    appleTokens.set('token-new', { appleId: 'apple-001', email: 'anya@privaterelay.appleid.com', emailVerified: true });
    const res = await call(null, 'POST', '/auth/apple', { identityToken: 'token-new', name: 'Anya Rao' });
    const { user, token } = ok(res);
    assert.equal(user.name, 'Anya Rao');
    assert.equal(user.emailVerified, true);
    assert.ok(jwt.verify(token, env.jwtSecret).sub);
    const stored = await User.findById(user._id).select('+password');
    assert.equal(stored.appleId, 'apple-001');
    assert.equal(stored.password, undefined);
    examples.appleSignIn = {
      request: { method: 'POST', url: '/auth/apple', body: { identityToken: '<from Apple>', name: 'Anya Rao' } },
      response: { success: true, data: { user, token: '<session token>' } },
    };
  });

  await check('signing in again finds the same account, even when Apple sends no email', async () => {
    appleTokens.set('token-again', { appleId: 'apple-001', email: null, emailVerified: false });
    const { user } = ok(await call(null, 'POST', '/auth/apple', { identityToken: 'token-again' }));
    assert.equal(user.name, 'Anya Rao');
    assert.equal(await User.countDocuments({ appleId: 'apple-001' }), 1);
  });

  await check('an address already registered is linked rather than duplicated', async () => {
    appleTokens.set('token-meera', { appleId: 'apple-002', email: meera.email, emailVerified: true });
    const { user } = ok(await call(null, 'POST', '/auth/apple', { identityToken: 'token-meera' }));
    assert.equal(user._id, id(meera));
    assert.equal((await User.findById(meera._id)).appleId, 'apple-002');
  });

  await check('a token Apple did not sign is refused, and so is a suspended account', async () => {
    assert.equal((await call(null, 'POST', '/auth/apple', { identityToken: 'forged' })).status, 401);
    assert.equal((await call(null, 'POST', '/auth/apple', {})).status, 400);
    await User.updateOne({ _id: blocked._id }, { $set: { appleId: 'apple-003' } });
    appleTokens.set('token-blocked', { appleId: 'apple-003', email: null, emailVerified: false });
    assert.equal((await call(null, 'POST', '/auth/apple', { identityToken: 'token-blocked' })).status, 403);
  });

  await check('an Apple-only account is told so when a password is tried', async () => {
    const res = await call(null, 'POST', '/auth/login', { email: 'anya@privaterelay.appleid.com', password: 'whatever123' });
    assert.equal(res.status, 401);
    assert.match(res.body.message, /Apple/);
  });

  // ---- Small fixes -------------------------------------------------------------

  section('Names and money');

  await check('branding says Daizo, also where "Splix" was stored as the old default', async () => {
    assert.equal(ok(await call(null, 'GET', '/app/branding')).branding.appName, 'Daizo');
    await mongoose.connection.collection('brandings').insertOne({ key: 'app', appName: 'Splix', logo: null });
    require('../src/services/branding.service').resetCache?.();
    const branding = require('../src/services/branding.service');
    assert.equal((await branding.getBranding()).appName, 'Daizo');
  });

  await check('an expense push is in rupees', async () => {
    pushes.length = 0;
    const body = { description: 'Groceries', amount: 450, paidBy: id(riya), participants: [id(riya), id(kabir)] };
    const res = await call(riya, 'POST', `/groups/${id(flat)}/expenses`, body);
    assert.ok([200, 201].includes(res.status), JSON.stringify(res.body));
    const push = pushes.find((p) => p.message.title === 'Expense Added');
    assert.ok(push, 'an expense push');
    assert.ok(push.message.body.includes('₹450.00'), push.message.body);
    assert.ok(!push.message.body.includes('$'));
  });

  // ---- Teardown ----------------------------------------------------------------

  section('Clean-up');
  await new Promise((resolve) => server.close(resolve));
  await check(`throwaway database ${dbName} is dropped`, async () => {
    await dropThrowawayDatabase();
    const { databases } = await mongoose.connection.getClient().db('admin').admin().listDatabases();
    assert.equal(databases.some((db) => db.name === dbName), false);
  });
  await mongoose.disconnect();

  if (EXAMPLES_OUT) {
    fs.writeFileSync(EXAMPLES_OUT, `${JSON.stringify(examples, null, 2)}\n`);
    print(`\nExamples written to ${EXAMPLES_OUT}`);
  }

  const failed = results.filter((result) => !result.ok).length;
  print(`\nSMOKE invites: ${results.length - failed} passed, ${failed} failed, ${results.length} cases`);
  return failed;
};

main()
  .then((failed) => process.exit(failed ? 1 : 0))
  .catch(async (err) => {
    console.error(`Smoke test could not run: ${err.message}`);
    await dropThrowawayDatabase().catch(() => {});
    process.exit(1);
  });
