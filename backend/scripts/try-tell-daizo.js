/**
 * Tries one Tell Daizo command on the running server, as a real account, and
 * prints the answer the app would get. Drafts only: nothing is saved (no
 * task, reminder or expense), only the usual cost log line. It counts toward
 * that account's free commands of the day.
 *
 * On the server:
 *   docker compose exec api node scripts/try-tell-daizo.js <email or username> "<command>" ["<group name>"]
 *
 * With no group name it is Home / Just me. Example:
 *   docker compose exec api node scripts/try-tell-daizo.js rajeev "Kal subah 9 baje doodh lena yaad dilao"
 */
require('dotenv').config();
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
const User = require('../src/models/User');
const Group = require('../src/models/Group');

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

(async () => {
  const [who, text, groupName] = process.argv.slice(2);
  if (!who || !text) {
    console.log('Usage: node scripts/try-tell-daizo.js <email or username> "<command>" ["<group name>"]');
    process.exit(1);
  }
  await mongoose.connect(env.mongoUri);
  try {
    const login = who.trim().toLowerCase();
    const user = await User.findOne({
      $or: [{ email: login }, { username: login }],
      deletedAt: { $exists: false },
    })
      .select('_id name')
      .lean();
    if (!user) throw new Error(`No account with email or username "${who}"`);

    let groupId = '';
    if (groupName) {
      const group = await Group.findOne({
        members: user._id,
        name: new RegExp(`^${escape(groupName.trim())}$`, 'i'),
      })
        .select('_id name')
        .lean();
      if (!group) throw new Error(`${user.name} has no group called "${groupName}"`);
      groupId = String(group._id);
      console.log(`Group: ${group.name}`);
    }

    // A short-lived session for this one call, made here on the server.
    const token = jwt.sign({ sub: String(user._id) }, env.jwtSecret, { expiresIn: '5m' });
    const started = Date.now();
    const res = await fetch(`http://127.0.0.1:${env.port}/api/v1/assistant/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text, groupId, tz: 'Asia/Kolkata', source: 'phone' }),
    });
    const body = await res.json().catch(() => null);
    console.log(`As: ${user.name}`);
    console.log(`HTTP ${res.status} in ${Date.now() - started} ms`);
    console.log(JSON.stringify(body, null, 2));
  } catch (err) {
    console.log(`Stopped: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
