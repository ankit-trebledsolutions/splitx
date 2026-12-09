/**
 * What Tell Daizo commands and bill scans really cost (spec 4: "log the real
 * cost per command for the first 100 test commands"). Reads the logs, oldest
 * first. Prices are OpenAI's list prices (src/utils/openaiPrices.js); the bill
 * on OpenAI's side is what counts.
 *
 * On the server:  docker compose exec api node scripts/assistant-costs.js [count]
 * Dollars to rupees: USD_TO_INR (default 85).
 */
require('dotenv').config();
const mongoose = require('mongoose');
const env = require('../src/config/env');
const AssistantLog = require('../src/models/AssistantLog');
const ReceiptScanLog = require('../src/models/ReceiptScanLog');

const USD_TO_INR = Number(process.env.USD_TO_INR || 85);
const when = (row) => row.createdAt.toISOString().slice(0, 19).replace('T', ' ');
const average = (rows, pick) => (rows.length ? rows.reduce((s, r) => s + (pick(r) ?? 0), 0) / rows.length : 0);

const commands = async (count) => {
  const rows = await AssistantLog.find({}).sort({ createdAt: 1 }).limit(count).lean();
  if (!rows.length) {
    console.log('No Tell Daizo commands yet.');
    return;
  }
  console.log('TELL DAIZO');
  console.log('when (UTC)           input  kinds                  ms     audio s  speech $   underst. $  tokens in/out  total Rs');
  let sum = 0;
  for (const row of rows) {
    const inr = ((row.speechUsd ?? 0) + (row.brainUsd ?? 0)) * USD_TO_INR;
    sum += inr;
    console.log(
      [
        when(row),
        row.input.padEnd(5),
        (row.kinds.join(',') || (row.error ?? '-')).padEnd(22),
        String(row.ms ?? '-').padStart(5),
        String(row.audioSeconds ?? '-').padStart(8),
        String(row.speechUsd ?? 0).padStart(9),
        String(row.brainUsd ?? 0).padStart(10),
        `${row.inputTokens ?? 0}/${row.outputTokens ?? 0}`.padStart(13),
        inr.toFixed(4).padStart(9),
      ].join('  ')
    );
  }
  const ok = rows.filter((row) => row.ok);
  const voice = rows.filter((row) => row.input === 'voice');
  console.log(`\n${rows.length} commands, ${ok.length} answered. Average answer time ${Math.round(average(ok, (r) => r.ms))} ms.`);
  console.log(`Total Rs ${sum.toFixed(2)}, average Rs ${(sum / rows.length).toFixed(4)} per command (at Rs ${USD_TO_INR} per $).`);
  if (voice.length) {
    const voiceInr = average(voice, (r) => ((r.speechUsd ?? 0) + (r.brainUsd ?? 0)) * USD_TO_INR);
    console.log(`Spoken commands only: average Rs ${voiceInr.toFixed(4)} each (${voice.length}).`);
  }
};

const scans = async (count) => {
  const rows = await ReceiptScanLog.find({}).sort({ createdAt: 1 }).limit(count).lean();
  if (!rows.length) {
    console.log('\nNo bill scans yet.');
    return;
  }
  console.log('\nBILL SCAN');
  console.log('when (UTC)           result        ms     $          tokens in/out  Rs');
  for (const row of rows) {
    console.log(
      [
        when(row),
        (row.ok ? 'read' : row.error ?? 'failed').padEnd(12),
        String(row.ms ?? '-').padStart(5),
        String(row.usd ?? 0).padStart(9),
        `${row.inputTokens ?? 0}/${row.outputTokens ?? 0}`.padStart(13),
        ((row.usd ?? 0) * USD_TO_INR).toFixed(4).padStart(7),
      ].join('  ')
    );
  }
  const inr = average(rows, (r) => (r.usd ?? 0) * USD_TO_INR);
  console.log(`\n${rows.length} scans. Average Rs ${inr.toFixed(4)} per scan, ${Math.round(average(rows, (r) => r.ms))} ms.`);
};

(async () => {
  const count = Math.max(1, Math.min(1000, Number(process.argv[2]) || 100));
  await mongoose.connect(env.mongoUri);
  await commands(count);
  await scans(count);
  await mongoose.disconnect();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
