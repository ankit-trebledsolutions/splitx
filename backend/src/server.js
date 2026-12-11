const app = require('./app');
const connectDB = require('./config/db');
const env = require('./config/env');
const realtime = require('./realtime/socket');
const aiItineraryService = require('./services/aiItinerary.service');
const reminderSweep = require('./services/reminderSweep.service');
const spendingSweep = require('./services/spendingSweep.service');
const walletSweep = require('./services/walletSweep.service');
const faceScanWorker = require('./services/faceScan.worker');
const integrations = require('./integrations/store');
const phoneLoginMigration = require('./migrations/phoneLogin');
const groupAdminsMigration = require('./migrations/groupAdmins');

// How long a shutdown waits for AI jobs to be closed before carrying on regardless.
const AI_ABORT_WAIT_MS = 3000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const start = async () => {
  try {
    await connectDB();
    // API keys saved in the admin panel, read before the first request so no
    // email or upload goes out on a key that has since been replaced. Never
    // stops the server: if they cannot be read, it runs on config/env.
    await integrations.start();
    // Phone-number sign-in: the email index and old profile numbers (see the
    // file). Never stops the server.
    await phoneLoginMigration.run();
    // More than one admin per group: older groups get their admin listed in
    // `admins` (see the file). Never stops the server.
    await groupAdminsMigration.run();
    // AI jobs the previous process was running died with it. Close them now
    // (putting back any itinerary caught mid-replace) rather than leaving their
    // groups locked until somebody opens one.
    await aiItineraryService
      .reapStale()
      .catch((err) => console.error('[ai] could not reap stale jobs:', err.message));

    const server = app.listen(env.port, () => {
      console.log(`Splity API listening on http://localhost:${env.port} (${env.nodeEnv})`);
    });
    // Socket.io shares the HTTP server (and port): plain requests go to
    // Express, WebSocket upgrades go to the realtime layer.
    realtime.init(server);

    // Reminder-time bookkeeping and the backup push (see reminderSweep.service).
    if (env.reminderSweep) reminderSweep.start();
    console.log(`[reminders] backup sweep is ${env.reminderSweep ? 'on' : 'off'}`);
    // Monthly repeat copies and the monthly spending summary (see
    // spendingSweep.service). On with the reminder sweep, for the same reason.
    if (env.reminderSweep) spendingSweep.start();
    // Wallet repair and call billing (see walletSweep.service). Always on.
    walletSweep.start();
    // Gallery photos through the face service, one at a time (see
    // faceScan.worker.service). Only with a face service to send them to.
    await faceScanWorker.start();
    console.log(`[face-scan] upload scanner is ${faceScanWorker.enabled() ? 'on' : 'waiting for a face engine (Amazon Rekognition keys or FACE_SERVICE_URL)'}`);

    const shutdown = async (signal) => {
      console.log(`${signal} received, shutting down`);
      reminderSweep.stop();
      spendingSweep.stop();
      walletSweep.stop();
      faceScanWorker.stop();
      // Before the sockets close, so requesters still get the "failed" event
      // instead of watching the planning animation until it times out.
      await Promise.race([
        aiItineraryService
          .abortLocalJobs()
          .catch((err) => console.error('[ai] could not abort running jobs:', err.message)),
        sleep(AI_ABORT_WAIT_MS),
      ]);
      await realtime.close();
      server.close(() => process.exit(0));
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
};

start();
