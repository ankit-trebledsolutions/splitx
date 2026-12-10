const mongoose = require('mongoose');
const env = require('./env');

// Mongoose formats a stack trace on every query, kept only to explain a
// "Query was already executed" error. About 2% of the server's CPU under
// load (load test 2026-12) for a message no code path here relies on.
mongoose.set('skipOriginalStackTraces', true);

const connectDB = async () => {
  mongoose.connection.on('connected', () => {
    console.log(`MongoDB connected: ${mongoose.connection.host}`);
  });
  mongoose.connection.on('error', (err) => {
    console.error('MongoDB connection error:', err.message);
  });

  await mongoose.connect(env.mongoUri);
};

module.exports = connectDB;
