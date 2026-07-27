const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { initDb, getDb, saveDb } = require('./db');

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception (server keeps running):', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection (server keeps running):', reason);
});

const app = express();
const PORT = process.env.PORT || 3000;
const MASTER_SECRET = process.env.MASTER_SECRET || 'yns_blocker_secret_change_me';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'admin_token_change_me';

app.use(cors());
app.use(express.json());

function hashKey(key) {
  return crypto.createHash('sha256').update(key).digest('hex');
}

function generateKey() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = crypto.randomBytes(15);
  let buf = '';
  for (let i = 0; i < 15; i++) {
    buf += chars[bytes[i] % chars.length];
  }
  return buf.slice(0, 5) + '-' + buf.slice(5, 10) + '-' + buf.slice(10, 15);
}

function queryOne(sql, params = []) {
  const db = getDb();
  const stmt = db.prepare(sql);
  stmt.bind(params);
  if (stmt.step()) {
    const cols = stmt.getColumnNames();
    const values = stmt.get();
    const row = {};
    cols.forEach((col, i) => { row[col] = values[i]; });
    stmt.free();
    return row;
  }
  stmt.free();
  return null;
}

function queryRun(sql, params = []) {
  const db = getDb();
  db.run(sql, params);
  saveDb();
}

function isDeviceBlocked(deviceId) {
  const row = queryOne('SELECT * FROM blocked_devices WHERE device_id = ?', [deviceId]);
  return !!row;
}

function queryCount(sql, params = []) {
  const db = getDb();
  const stmt = db.prepare(sql);
  stmt.bind(params);
  if (stmt.step()) {
    const row = stmt.getAsObject();
    stmt.free();
    return row;
  }
  stmt.free();
  return { cnt: 0 };
}

app.post('/api/activate', (req, res) => {
  try {
    const { key, deviceId } = req.body;
    if (!key || !deviceId) {
      return res.json({ valid: false, error: 'missing_fields' });
    }

    if (isDeviceBlocked(deviceId)) {
      return res.json({ valid: false, error: 'device_blocked' });
    }

    const keyHash = hashKey(key);
    const existing = queryOne('SELECT * FROM activations WHERE key_hash = ?', [keyHash]);

    if (!existing) {
      return res.json({ valid: false, error: 'invalid_key' });
    }

    if (existing.used) {
      return res.json({ valid: false, error: 'already_used' });
    }

    const now = Date.now();
    const expiresAt = existing.duration_ms ? now + existing.duration_ms : existing.expires_at;
    queryRun('UPDATE activations SET device_id = ?, activated_at = ?, used = 1, expires_at = ? WHERE key_hash = ?', [deviceId, now, expiresAt, keyHash]);

    res.json({ valid: true, expiresAt });
  } catch (e) {
    console.error('Activate error:', e);
    res.status(500).json({ valid: false, error: 'server_error' });
  }
});

app.post('/api/validate', (req, res) => {
  try {
    const { deviceId } = req.body;
    if (!deviceId) {
      return res.json({ valid: false, error: 'missing_device_id' });
    }

    if (isDeviceBlocked(deviceId)) {
      return res.json({ valid: false, error: 'device_blocked' });
    }

    const activation = queryOne('SELECT * FROM activations WHERE device_id = ? AND used = 1', [deviceId]);

    if (!activation) {
      return res.json({ valid: false, error: 'not_found' });
    }

    const now = Date.now();
    if (now >= activation.expires_at) {
      return res.json({ valid: false, error: 'expired' });
    }

    res.json({ valid: true, expiresAt: activation.expires_at });
  } catch (e) {
    console.error('Validate error:', e);
    res.status(500).json({ valid: false, error: 'server_error' });
  }
});

app.post('/admin/generate', (req, res) => {
  try {
    const auth = req.headers.authorization;
    if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) {
      return res.status(403).json({ error: 'forbidden' });
    }

    const count = req.body.count || 1;
    const months = req.body.months || 3;
    const durationMs = req.body.duration_ms || (months * 30 * 24 * 60 * 60 * 1000);
    const expiresAt = Date.now() + durationMs;

    const keys = [];
    for (let i = 0; i < count; i++) {
      const key = generateKey();
      const keyHash = hashKey(key);
      queryRun('INSERT OR IGNORE INTO activations (key_hash, expires_at, duration_ms) VALUES (?, ?, ?)', [keyHash, expiresAt, durationMs]);
      keys.push(key);
    }

    res.json({ keys, expiresAt, count: keys.length });
  } catch (e) {
    console.error('Generate error:', e);
    res.status(500).json({ error: 'server_error' });
  }
});

app.post('/admin/clear', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  queryRun('DELETE FROM activations', []);
  res.json({ cleared: true });
});

app.get('/admin/keys', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const row = queryCount('SELECT COUNT(*) as cnt FROM activations', []);
  res.json({ count: row.cnt });
});

app.get('/admin/activations', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const db = getDb();
  const stmt = db.prepare('SELECT id, key_hash, device_id, activated_at, expires_at, duration_ms, used FROM activations ORDER BY id DESC LIMIT 100');
  const list = [];
  while (stmt.step()) list.push(stmt.getAsObject());
  stmt.free();
  res.json({ activations: list });
});

app.post('/admin/block-device', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const { deviceId } = req.body;
  if (!deviceId) return res.json({ error: 'missing_device_id' });
  queryRun('INSERT OR IGNORE INTO blocked_devices (device_id, blocked_at) VALUES (?, ?)', [deviceId, Date.now()]);
  res.json({ blocked: true, deviceId });
});

app.post('/admin/unblock-device', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const { deviceId } = req.body;
  if (!deviceId) return res.json({ error: 'missing_device_id' });
  queryRun('DELETE FROM blocked_devices WHERE device_id = ?', [deviceId]);
  res.json({ unblocked: true, deviceId });
});

app.get('/admin/blocked-devices', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const db = getDb();
  const stmt = db.prepare('SELECT device_id, blocked_at FROM blocked_devices');
  const devices = [];
  while (stmt.step()) devices.push(stmt.getAsObject());
  stmt.free();
  res.json({ devices });
});

app.post('/admin/kick', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const { key } = req.body;
  if (!key) return res.json({ error: 'missing_key' });
  queryRun('DELETE FROM activations WHERE key_hash = ?', [hashKey(key)]);
  res.json({ kicked: true });
});

app.get('/admin/keys-list', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const db = getDb();
  const stmt = db.prepare('SELECT id, key_hash, device_id, activated_at, expires_at, duration_ms, used FROM activations ORDER BY id DESC');
  const keys = [];
  const now = Date.now();
  while (stmt.step()) {
    const row = stmt.getAsObject();
    row.days_remaining = row.expires_at ? Math.max(0, Math.floor((row.expires_at - now) / 86400000)) : null;
    row.status = !row.used ? 'unused' : (now >= row.expires_at ? 'expired' : 'active');
    row.activated_at_date = row.activated_at ? new Date(row.activated_at).toISOString() : null;
    row.expires_at_date = row.expires_at ? new Date(row.expires_at).toISOString() : null;
    keys.push(row);
  }
  stmt.free();
  res.json({ keys });
});

app.post('/admin/deactivate', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const { key } = req.body;
  if (!key) return res.json({ error: 'missing_key' });
  queryRun('UPDATE activations SET used = 0, device_id = NULL, activated_at = NULL, expires_at = NULL WHERE key_hash = ?', [hashKey(key)]);
  res.json({ deactivated: true });
});

app.post('/admin/reactivate', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const { key, deviceId } = req.body;
  if (!key) return res.json({ error: 'missing_key' });
  const now = Date.now();
  const existing = queryOne('SELECT duration_ms FROM activations WHERE key_hash = ?', [hashKey(key)]);
  if (!existing) return res.json({ error: 'key_not_found' });
  const duration = existing.duration_ms || 7776000000;
  const expiresAt = now + duration;
  queryRun('UPDATE activations SET used = 1, device_id = ?, activated_at = ?, expires_at = ? WHERE key_hash = ?', [deviceId || 'manual', now, expiresAt, hashKey(key)]);
  res.json({ reactivated: true, expiresAt });
});

app.post('/admin/expire-key', (req, res) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) return res.status(403).json({ error: 'forbidden' });
  const { key } = req.body;
  if (!key) return res.json({ error: 'missing_key' });
  queryRun('UPDATE activations SET expires_at = ? WHERE key_hash = ?', [Date.now() - 1, hashKey(key)]);
  res.json({ expired: true });
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy' });
});

app.use((err, req, res, next) => {
  console.error('Unhandled route error:', err);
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
    console.error('Failed to initialize database:', err);
    if (retriesLeft > 0) {
      console.log(`Retrying DB init in ${delayMs}ms (${retriesLeft} attempts left)...`);
      setTimeout(() => startWithRetry(retriesLeft - 1, delayMs), delayMs);
    } else {
      console.error('Out of retries, exiting so the process manager can restart the container.');
      process.exit(1);
    }
  });
}

startWithRetry();
