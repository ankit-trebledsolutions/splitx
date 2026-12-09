/**
 * Tries Tell Daizo on the running server, as a real account, and prints the
 * answer the app would get and what it cost. Drafts only: nothing is saved
 * (no task, reminder or expense), only the usual cost log line. Each command
 * counts toward that account's free commands of the day.
 *
 * On the server (run from /opt/splitx):
 *   A typed command:
 *     docker compose exec api node scripts/try-tell-daizo.js <email or username> "<command>" ["<group name>"]
 *   A recording (copy it into the container first):
 *     docker compose cp ./command.m4a api:/tmp/command.m4a
 *     docker compose exec api node scripts/try-tell-daizo.js <email or username> --audio /tmp/command.m4a ["<group name>"]
 *   Rishi's four test commands, one after another:
 *     docker compose exec api node scripts/try-tell-daizo.js <email or username> --rishi "<group name>"
 *
 * With no group name it is Home / Just me.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
const User = require('../src/models/User');
const Group = require('../src/models/Group');
const AssistantLog = require('../src/models/AssistantLog');

const USD_TO_INR = Number(process.env.USD_TO_INR || 85);
const RISHI_FOUR = [
  'Remind me to pay rent on Sunday at 10 am',
  'Add milk and eggs to groceries',
  'Paid 1200 for dinner, split with everyone',
  'Kal subah 7 baje Aman ko gym ka reminder',
];
const AUDIO_TYPES = { '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.webm': 'audio/webm', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const usage = () => {
  console.log('Usage: node scripts/try-tell-daizo.js <email or username> "<command>" ["<group name>"]');
  console.log('       node scripts/try-tell-daizo.js <email or username> --audio <file> ["<group name>"]');
  console.log('       node scripts/try-tell-daizo.js <email or username> --rishi ["<group name>"]');
  process.exit(1);
};

const send = async ({ token, groupId, text, audioFile }) => {
  const url = `http://127.0.0.1:${env.port}/api/v1/assistant/${audioFile ? 'voice' : 'text'}`;
  const headers = { Authorization: `Bearer ${token}` };
  let body;
  if (audioFile) {
    const type = AUDIO_TYPES[path.extname(audioFile).toLowerCase()] ?? 'application/octet-stream';
    body = new FormData();
    body.append('audio', new Blob([fs.readFileSync(audioFile)], { type }), path.basename(audioFile));
    body.append('groupId', groupId);
    body.append('tz', 'Asia/Kolkata');
    body.append('source', 'phone');
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ text, groupId, tz: 'Asia/Kolkata', source: 'phone' });
  }
  const started = new Date();
  const res = await fetch(url, { method: 'POST', headers, body });
  const json = await res.json().catch(() => null);
  return { res, json, started, ms: Date.now() - started.getTime() };
};

(async () => {
  const [who, second, ...rest] = process.argv.slice(2);
  if (!who || !second) usage();
  let commands;
  let groupName;
  let audioFile = null;
  if (second === '--audio') {
    [audioFile, groupName] = rest;
    if (!audioFile) usage();
    if (!fs.existsSync(audioFile)) {
      console.log(`No file at ${audioFile}. Copy it into the container with docker compose cp first.`);
      process.exit(1);
    }
    commands = [null];
  } else if (second === '--rishi') {
    [groupName] = rest;
    commands = RISHI_FOUR;
  } else {
    commands = [second];
    [groupName] = rest;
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
    console.log(`As: ${user.name}`);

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

    // A short-lived session for these calls, made here on the server.
    const token = jwt.sign({ sub: String(user._id) }, env.jwtSecret, { expiresIn: '5m' });
    const costs = [];
    for (const text of commands) {
      console.log(`\n=== ${text ?? `Recording ${audioFile}`}`);
      const { res, json, started, ms } = await send({ token, groupId, text, audioFile });
      console.log(`HTTP ${res.status} in ${ms} ms`);
      console.log(JSON.stringify(json, null, 2));
      const log = await AssistantLog.findOne({ user: user._id, createdAt: { $gte: started } }).sort({ createdAt: -1 }).lean();
      if (log) {
        const inr = ((log.speechUsd ?? 0) + (log.brainUsd ?? 0)) * USD_TO_INR;
        costs.push(inr);
        console.log(
          `Cost: Rs ${inr.toFixed(4)} (speech $${log.speechUsd ?? 0}, understanding $${log.brainUsd ?? 0}, ` +
            `${log.inputTokens ?? 0}/${log.outputTokens ?? 0} tokens, ${log.model ?? '-'})`
        );
      }
    }
    if (costs.length > 1) {
      const avg = costs.reduce((s, c) => s + c, 0) / costs.length;
      console.log(`\nAverage Rs ${avg.toFixed(4)} per command over ${costs.length} (at Rs ${USD_TO_INR} per $).`);
    }
  } catch (err) {
    console.log(`Stopped: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
