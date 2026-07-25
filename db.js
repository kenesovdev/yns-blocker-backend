const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'data.db'));

db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS activations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key_hash TEXT NOT NULL UNIQUE,
    device_id TEXT,
    activated_at INTEGER,
    expires_at INTEGER,
    used INTEGER DEFAULT 0
  )
`);

module.exports = db;
