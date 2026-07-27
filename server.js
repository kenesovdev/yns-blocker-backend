const express = require('express');
const cors = require('cors');
const { initDb } = require('./src/models/db');

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

app.use('/api', require('./src/routes/activate'));
app.use('/admin', require('./src/routes/admin'));

app.get('/health', (req, res) => {
  res.json({ status: 'healthy' });
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  if (!res.headersSent) {
    res.status(500).json({ error: 'server_error' });
  }
});

function startWithRetry(retriesLeft = 5, delayMs = 3000) {
  initDb().then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server running on port ${PORT}`);
    });
  }).catch(err => {
    console.error('Failed to init DB:', err);
    if (retriesLeft > 0) {
      console.log(`Retrying in ${delayMs}ms (${retriesLeft} left)...`);
      setTimeout(() => startWithRetry(retriesLeft - 1, delayMs), delayMs);
    } else {
      console.error('Out of retries, exiting.');
      process.exit(1);
    }
  });
}

startWithRetry();
