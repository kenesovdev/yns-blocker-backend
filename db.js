const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'data.db');

let db;
let initPromise;

async function initDb() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const SQL = await initSqlJs();
    if (fs.existsSync(DB_PATH)) {
      const buffer = fs.readFileSync(DB_PATH);
      db = new SQL.Database(buffer);
    } else {
      db = new SQL.Database();
    }

    db.run(`
      CREATE TABLE IF NOT EXISTS activations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key_hash TEXT NOT NULL UNIQUE,
        device_id TEXT,
        activated_at INTEGER,
        expires_at INTEGER,
        duration_ms INTEGER DEFAULT 2592000000,
        used INTEGER DEFAULT 0
      )
    `);

    try { db.run("ALTER TABLE activations ADD COLUMN duration_ms INTEGER DEFAULT 2592000000"); } catch (e) {}

    saveDb();
  })();
  return initPromise;
}

function getDb() {
  return db;
}

function saveDb() {
  if (db) {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
  }
}

module.exports = { initDb, getDb, saveDb };
