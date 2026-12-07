/**
 * What Tell Daizo commands really cost (spec 4: "log the real cost per command
 * for the first 100 test commands"). Reads the AssistantLog, oldest first.
 *
 * On the server:  docker compose exec backend node scripts/assistant-costs.js [count]
 */
require('dotenv').config();
const mongoose = require('mongoose');
const env = require('../src/config/env');
const AssistantLog = require('../src/models/AssistantLog');

const USD_TO_INR = Number(process.env.USD_TO_INR || 85);

(async () => {
  const count = Math.max(1, Math.min(1000, Number(process.argv[2]) || 100));
  await mongoose.connect(env.mongoUri);
  const rows = await AssistantLog.find({}).sort({ createdAt: 1 }).limit(count).lean();
  if (!rows.length) {
    console.log('No Tell Daizo commands yet.');
  } else {
    console.log('when (UTC)           input  kinds                  ms     audio s  Sarvam Rs  Claude $   tokens in/out  total Rs');
    let sum = 0;
    for (const row of rows) {
      const inr = (row.sarvamInr ?? 0) + (row.claudeUsd ?? 0) * USD_TO_INR;
      sum += inr;
      console.log(
        [
          row.createdAt.toISOString().slice(0, 19).replace('T', ' '),
          row.input.padEnd(5),
          (row.kinds.join(',') || (row.error ?? '-')).padEnd(22),
          String(row.ms ?? '-').padStart(5),
          String(row.audioSeconds ?? '-').padStart(8),
          String(row.sarvamInr ?? 0).padStart(9),
          String(row.claudeUsd ?? 0).padStart(9),
          `${row.inputTokens ?? 0}/${row.outputTokens ?? 0}`.padStart(13),
          inr.toFixed(4).padStart(9),
        ].join('  ')
      );
    }
    const ok = rows.filter((row) => row.ok);
    const avgMs = ok.length ? Math.round(ok.reduce((s, r) => s + (r.ms ?? 0), 0) / ok.length) : 0;
    console.log(`\n${rows.length} commands, ${ok.length} answered. Average answer time ${avgMs} ms.`);
    console.log(`Total Rs ${sum.toFixed(2)}, average Rs ${(sum / rows.length).toFixed(4)} per command (at Rs ${USD_TO_INR} per $).`);
  }
  await mongoose.disconnect();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
