/**
 * Tries the smart itinerary planner (12 Dec 2026) on the running server, as a
 * real account in one of its trip groups, the way the app does: Tell Daizo
 * with focus "itinerary", the 202 job and its polling, then prints the plan,
 * checks it against the brief and says what it cost.
 *
 * By default it only makes drafts: nothing in the itinerary changes and no
 * credits are used (the AI and Google calls themselves still cost money).
 * With --apply each plan is applied and undone straight away, which uses
 * credits and posts chat lines in the group: use a test group for that.
 *
 * On the server, from /opt/splitx, with no rebuild needed (after git pull):
 *   docker compose exec -T api node - <email or username> "<trip group name>" [options] < backend/scripts/try-smart-planner.js
 * Options:
 *   --check          only check the settings (no AI; one Google drive time)
 *   --say "<text>"   one request of your own instead of the standard ones
 *   --trip           also "Plan my whole trip again" (the biggest one)
 *   --apply          apply each plan, then undo it (admins only; uses credits)
 *   --audio <file>   also try voice to text with a recording copied into the
 *                    container first (docker compose cp ./note.m4a api:/tmp/note.m4a)
 */
const path = require('path');

// Run from a file or piped in on stdin: either way from the backend folder.
const ROOT = __dirname === '.' ? process.cwd() : path.join(__dirname, '..');
const need = (file) => require(path.join(ROOT, file));
require(path.join(ROOT, 'node_modules', 'dotenv')).config({ path: path.join(ROOT, '.env') });

const fs = require('fs');
const mongoose = need('node_modules/mongoose');
const jwt = need('node_modules/jsonwebtoken');
const env = need('src/config/env');
const integrations = need('src/integrations/store');
const travel = need('src/services/travel.service');
const User = need('src/models/User');
const Group = need('src/models/Group');
const ItineraryDay = need('src/models/ItineraryDay');
const AssistantLog = need('src/models/AssistantLog');
const PlaceLookup = need('src/models/PlaceLookup');
const WebSearchCache = need('src/models/WebSearchCache');

const USD_TO_INR = Number(process.env.USD_TO_INR || 85);
// Rough list prices, for the estimate only.
const GOOGLE_SEARCH_USD = 0.035; // Places Text Search with rating and hours
const GOOGLE_HOURS_USD = 0.02; // Place Details with hours
const GOOGLE_DRIVE_USD = 0.005; // Routes, one drive time
const WEB_SEARCH_USD = 0.01; // OpenAI web search, per search (plus its tokens)

const MEALS = [
  [/breakfast/i, 8 * 60, 10 * 60, 'breakfast 8:00-10:00'],
  [/lunch/i, 12 * 60 + 30, 14 * 60 + 30, 'lunch 12:30-14:30'],
  [/dinner/i, 19 * 60 + 30, 22 * 60, 'dinner 19:30-22:00'],
];

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const minutes = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const clock = (m) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const usage = () => {
  console.log('Usage: node - <email or username> "<trip group name>" [--check] [--say "<text>"] [--trip] [--apply] [--audio <file>]');
  process.exit(1);
};

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i === -1) return null;
  args.splice(i, 1);
  return true;
};
const option = (name) => {
  const i = args.indexOf(name);
  if (i === -1) return null;
  const [, value] = args.splice(i, 2);
  if (!value) usage();
  return value;
};

const api = async (token, method, url, body) => {
  const isForm = body instanceof FormData;
  const res = await fetch(`http://127.0.0.1:${env.port}/api/v1${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, data: json?.data };
};

// What the app does: ask, and on 202 ask for the job every 2 seconds.
const askLikeTheApp = async (token, groupId, text) => {
  const started = Date.now();
  const first = await api(token, 'POST', '/assistant/text', { text, groupId, tz: 'Asia/Kolkata', focus: 'itinerary', source: 'phone' });
  if (first.status !== 202) return { ...first, ms: Date.now() - started, job: false };
  console.log(`  202 after ${Date.now() - started} ms, job ${first.data.jobId}: waiting like the app...`);
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const job = await api(token, 'GET', `/assistant/jobs/${first.data.jobId}`);
    if (job.status !== 200) return { ...job, ms: Date.now() - started, job: true };
    if (job.data.status === 'done') return { status: 200, data: job.data.result, ms: Date.now() - started, job: true };
    if (job.data.status === 'failed') return { status: 500, json: job.json, ms: Date.now() - started, job: true };
    if (Date.now() - started > 120000) return { status: 504, json: { message: 'still working after 2 minutes' }, ms: Date.now() - started, job: true };
  }
};

/** The plan, printed, and checked against the brief. Returns the number of failed checks. */
const report = (draft, { startDate }) => {
  console.log(`  Reply: ${draft.reply}`);
  if (draft.trip) console.log(`  Trip after: ${draft.trip.days} ${draft.trip.days === 1 ? "day" : "days"}, ${draft.trip.startDate ?? 'no start date'} to ${draft.trip.endDate ?? '-'}`);
  if (draft.removedDays?.length) console.log(`  Removed days: ${draft.removedDays.join(', ')}`);
  if (!draft.days) {
    console.log(`  (no whole days: ${draft.changes?.length ?? 0} single changes, ${draft.suggestions?.length ?? 0} suggestions)`);
    return 0;
  }
  let failed = 0;
  const check = (ok, text) => {
    if (!ok) failed += 1;
    console.log(`    ${ok ? 'PASS' : 'FAIL'}  ${text}`);
  };
  for (const day of draft.days) {
    console.log(`\n  Day ${day.dayNumber} (${day.date ?? 'no date'}, ${day.status}): ${day.title}`);
    const acts = day.activities;
    for (const a of acts) {
      const start = minutes(a.time);
      const end = start === null ? '' : `-${clock(start + (a.durationMins || 0))}`;
      const drive = a.travelMins ? `  drive ${a.travelMins} min` : '';
      const where = a.place ? `  [${a.place.name}${a.place.address ? `, ${a.place.address}` : ''}]` : '  [no place]';
      const moved = a.from ? `  (was day ${a.from.dayNumber} ${a.from.time})` : '';
      console.log(`    ${a.time || '--:--'}${end}  ${a.title}${where}${drive}  ${a.status}${moved}${a.why ? `\n           why: ${a.why}` : ''}`);
    }
    if (day.status === 'changed') continue; // a later day moving up: its own activities, as they were
    const timed = acts.filter((a) => minutes(a.time) !== null);
    const overlaps = [];
    for (let i = 1; i < timed.length; i += 1) {
      const end = minutes(timed[i - 1].time) + (timed[i - 1].durationMins || 0) + (timed[i].travelMins || 0);
      if (end > minutes(timed[i].time)) overlaps.push(`${timed[i - 1].title} -> ${timed[i].title}`);
    }
    check(overlaps.length === 0, `no overlaps with the drive${overlaps.length ? `: ${overlaps.join('; ')}` : ''}`);
    check(acts.length <= 6, `at most 6 stops (${acts.length})`);
    check(acts.every((a) => (a.travelMins ?? 0) % 5 === 0), 'drive times rounded to 5 minutes');
    check(timed.length === acts.length, 'every stop has a time');
    const placed = acts.filter((a) => a.place).length;
    check(placed >= Math.ceil(acts.length / 2), `real places found (${placed} of ${acts.length})`);
    for (const [pattern, from, to, text] of MEALS) {
      for (const a of acts.filter((x) => pattern.test(x.title) && minutes(x.time) !== null)) {
        check(minutes(a.time) >= from && minutes(a.time) <= to, `${text}: ${a.title} at ${a.time}`);
      }
    }
    for (const a of acts.filter((x) => /\bclub\b|tito|nightclub/i.test(x.title) && minutes(x.time) !== null)) {
      const at = minutes(a.time);
      console.log(`    ${at >= 22 * 60 || at < 4 * 60 ? 'PASS' : 'NOTE'}  clubs from 22:00: ${a.title} at ${a.time}`);
    }
    if (startDate) check(day.date === addDays(startDate, day.dayNumber - 1), `date fits the trip start (${day.date})`);
  }
  return failed;
};

(async () => {
  const onlyCheck = flag('--check');
  const wholeTrip = flag('--trip');
  const apply = flag('--apply');
  const own = option('--say');
  const audioFile = option('--audio');
  const [who, groupName] = args;
  if (!who || (!groupName && !onlyCheck)) usage();

  await mongoose.connect(env.mongoUri);
  await integrations.refresh();
  const since = new Date();
  try {
    // ---- Settings ---------------------------------------------------------------
    const openai = integrations.openai();
    const google = integrations.googlePlaces();
    console.log('Settings');
    console.log(`  OpenAI key: ${openai.apiKey ? 'set' : 'MISSING'}, model ${openai.assistantModel || '(default)'}`);
    console.log(`  Google key: ${google.apiKey ? 'set' : 'MISSING'}`);
    const release = await fetch(`http://127.0.0.1:${env.port}/api/v1/app/release?platform=android`).then((r) => r.json()).catch(() => null);
    console.log(`  App features: ${JSON.stringify(release?.data?.release?.features ?? 'could not read /app/release')}`);
    const [leg] = await travel.legMinutes([[{ lat: 15.4989, lng: 73.8278 }, { lat: 15.5439, lng: 73.7553 }]]);
    console.log(
      leg?.source === 'google'
        ? `  Google Routes: working (Panaji to Calangute ${leg.minutes} min by road)`
        : `  Google Routes: NOT working, drive times are estimated from the map (${leg?.minutes ?? '-'} min). Enable "Routes API" for the Google key.`
    );
    if (onlyCheck) return;

    // ---- Who and where ------------------------------------------------------------
    const login = who.trim().toLowerCase();
    const user = await User.findOne({ $or: [{ email: login }, { username: login }], deletedAt: { $exists: false } })
      .select('_id name')
      .lean();
    if (!user) throw new Error(`No account with email or username "${who}"`);
    const group = await Group.findOne({ members: user._id, name: new RegExp(`^${escape(groupName.trim())}$`, 'i') })
      .select('_id name groupType location startDate totalDays admins admin')
      .lean();
    if (!group) throw new Error(`${user.name} has no group called "${groupName}"`);
    if (group.groupType !== 'trip') throw new Error(`"${group.name}" is not a trip group`);
    const days = await ItineraryDay.find({ group: group._id }).select('dayNumber').sort({ dayNumber: 1 }).lean();
    const startDate = group.startDate ? new Date(group.startDate).toISOString().slice(0, 10) : null;
    const isAdmin = [group.admin, ...(group.admins ?? [])].some((id) => id && String(id) === String(user._id));
    console.log(`\nAs ${user.name} in "${group.name}" (${group.location || 'no destination'}, ${days.length} days planned, trip ${group.totalDays ?? '-'} days, starts ${startDate ?? 'no date'}, ${isAdmin ? 'admin' : 'not an admin'})`);
    if (apply && !isAdmin) throw new Error('--apply needs an admin of the group');

    const token = jwt.sign({ sub: String(user._id) }, env.jwtSecret, { expiresIn: '30m' });
    const last = days.at(-1)?.dayNumber ?? 0;
    const requests = own
      ? [own]
      : [
          'Add one more day: a beach until sunset, then a famous dinner and a night out',
          ...(last >= 1 ? ['Change day 1 completely, make it a relaxed day with good food'] : []),
          ...(last >= 2 ? [`Remove day ${last}`] : []),
          ...(wholeTrip ? ['Plan my whole trip again'] : []),
        ];

    // ---- The requests ---------------------------------------------------------------
    let failed = 0;
    const timings = [];
    for (const text of requests) {
      console.log(`\n=== ${text}`);
      const asked = await askLikeTheApp(token, String(group._id), text);
      console.log(`  HTTP ${asked.status}, ${(asked.ms / 1000).toFixed(1)} s${asked.job ? ' (as a job)' : ''}`);
      timings.push(`${text.slice(0, 40)}: ${(asked.ms / 1000).toFixed(1)} s`);
      if (asked.status !== 200) {
        console.log(`  Failed: ${JSON.stringify(asked.json)}`);
        failed += 1;
        continue;
      }
      const draft = asked.data?.drafts?.[0];
      if (!draft) {
        console.log(`  No draft: ${asked.data?.reply ?? JSON.stringify(asked.data)}`);
        continue;
      }
      failed += report(draft, { startDate });

      if (apply && draft.draftId) {
        const done = await api(token, 'POST', '/assistant/commit', { draftId: draft.draftId, source: 'phone' });
        const created = done.data?.created;
        console.log(`\n  Applied: HTTP ${done.status}${created ? `, ${created.applied} applied, ${created.creditsUsed} credits, trip ${created.trip?.days ?? '-'} days` : ` ${JSON.stringify(done.json)}`}`);
        if (done.status === 201) {
          const undone = await api(token, 'POST', `/groups/${group._id}/itinerary/undo/${draft.draftId}`);
          const back = await ItineraryDay.countDocuments({ group: group._id });
          const trip = await Group.findById(group._id).select('totalDays').lean();
          console.log(`  Undone: HTTP ${undone.status}, ${back} days, trip ${trip.totalDays ?? '-'} days (was ${days.length} days, trip ${group.totalDays ?? '-'})`);
          if (undone.status !== 200 || back !== days.length || (trip.totalDays ?? null) !== (group.totalDays ?? null)) failed += 1;
        } else failed += 1;
      }
    }

    // ---- Voice to text --------------------------------------------------------------
    if (audioFile) {
      console.log(`\n=== Voice to text: ${audioFile}`);
      if (!fs.existsSync(audioFile)) throw new Error(`No file at ${audioFile}. Copy it in with docker compose cp first.`);
      const form = new FormData();
      form.append('audio', new Blob([fs.readFileSync(audioFile)], { type: 'audio/mp4' }), path.basename(audioFile));
      form.append('tz', 'Asia/Kolkata');
      const startedAt = Date.now();
      const heard = await api(token, 'POST', '/assistant/transcribe', form);
      console.log(`  HTTP ${heard.status}, ${((Date.now() - startedAt) / 1000).toFixed(1)} s: ${JSON.stringify(heard.data ?? heard.json)}`);
      if (heard.status !== 200) failed += 1;
    }

    // ---- What it cost ------------------------------------------------------------------
    const logs = await AssistantLog.find({ user: user._id, createdAt: { $gte: since } }).lean();
    const aiUsd = logs.reduce((s, l) => s + (l.speechUsd ?? 0) + (l.brainUsd ?? 0), 0);
    const tokensIn = logs.reduce((s, l) => s + (l.inputTokens ?? 0), 0);
    const tokensOut = logs.reduce((s, l) => s + (l.outputTokens ?? 0), 0);
    const lookups = await PlaceLookup.find({ user: user._id, at: { $gte: since }, provider: 'google' }).select('key').lean();
    const hours = lookups.filter((l) => String(l.key).startsWith('hours|')).length;
    const searches = lookups.length - hours;
    const research = await WebSearchCache.countDocuments({ key: /^places\|/, updatedAt: { $gte: since } });
    const webUsd = research * 2 * WEB_SEARCH_USD;
    const googleUsd = searches * GOOGLE_SEARCH_USD + hours * GOOGLE_HOURS_USD;
    console.log('\nCost (estimate)');
    console.log(`  OpenAI: $${aiUsd.toFixed(4)} for ${tokensIn}/${tokensOut} tokens, plus ${research * 2} web searches (about $${webUsd.toFixed(2)})`);
    console.log(`  Google: ${searches} place searches and ${hours} opening-hours lookups (about $${googleUsd.toFixed(2)}), plus drive times at about $${GOOGLE_DRIVE_USD} each`);
    console.log(`  Total about Rs ${((aiUsd + webUsd + googleUsd) * USD_TO_INR).toFixed(0)} (at Rs ${USD_TO_INR} per $). A city's research is kept 7 days, so the next plans there cost less.`);
    console.log(`\nTimes: ${timings.join(' | ')}`);
    console.log(failed ? `\n${failed} check(s) FAILED: see above.` : '\nEvery check passed.');
    if (failed) process.exitCode = 1;
  } catch (err) {
    console.log(`Stopped: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
