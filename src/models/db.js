const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', '..', 'data.db');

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
        key_plain TEXT,
        device_id TEXT,
        activated_at INTEGER,
        expires_at INTEGER,
        duration_ms INTEGER,
        used INTEGER DEFAULT 0
      )
    `);
    try { db.run("ALTER TABLE activations ADD COLUMN duration_ms INTEGER"); } catch (e) {}
    try { db.run("ALTER TABLE activations ADD COLUMN key_plain TEXT"); } catch (e) {}
    try { db.run("ALTER TABLE activations ADD COLUMN comment TEXT"); } catch (e) {}

    db.run(`CREATE TABLE IF NOT EXISTS blocked_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL UNIQUE,
      blocked_at INTEGER NOT NULL,
      reason TEXT
    )`);

    saveDb();
  })();
  return initPromise;
}

function getDb() {
  return db;
}

function saveDb() {
  if (db) {
    try {
      const data = db.export();
      const buffer = Buffer.from(data);
      fs.writeFileSync(DB_PATH, buffer);
    } catch (e) {
      console.error('Failed to save DB to disk:', e);
    }
  }
}

function queryOne(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  if (stmt.step()) {
    const row = stmt.getAsObject();
    stmt.free();
    return row;
  }
  stmt.free();
  return null;
}

function queryRun(sql, params = []) {
  db.run(sql, params);
  saveDb();
}

function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

module.exports = { initDb, getDb, saveDb, queryOne, queryRun, queryAll };
