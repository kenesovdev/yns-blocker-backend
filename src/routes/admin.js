const { Router } = require('express');
const { queryOne, queryRun, queryAll } = require('../models/db');
const { hashKey, generateKey } = require('../utils/crypto');
const path = require('path');
const fs = require('fs');

const router = Router();

const ADMIN_USER = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASSWORD || process.env.ADMIN_TOKEN || 'admin_token_change_me';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'admin_token_change_me';

router.get('/', (req, res) => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'views', 'admin.html'), 'utf-8');
  res.type('html').send(html);
});

router.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (username === ADMIN_USER && password === ADMIN_PASS) {
    return res.json({ token: ADMIN_TOKEN });
  }
  res.status(401).json({ error: 'invalid_credentials' });
});

router.use((req, res, next) => {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) {
    return res.status(403).json({ error: 'forbidden' });
  }
  next();
});

router.get('/stats', (req, res) => {
  try {
    const total = queryOne('SELECT COUNT(*) as cnt FROM activations');
    const used = queryOne('SELECT COUNT(*) as cnt FROM activations WHERE used = 1');
    const active = queryAll('SELECT * FROM activations WHERE used = 1');
    const now = Date.now();
    const activeCount = active.filter(r => r.expires_at > now).length;
    const devices = queryOne('SELECT COUNT(DISTINCT device_id) as cnt FROM activations WHERE device_id IS NOT NULL');
    const blocked = queryOne('SELECT COUNT(*) as cnt FROM blocked_devices');
    res.json({
      total: total.cnt,
      used: used.cnt,
      active: activeCount,
      expired: used.cnt - activeCount,
      unused: total.cnt - used.cnt,
      unique_devices: devices.cnt,
      blocked_devices: blocked.cnt
    });
  } catch (e) {
    console.error('Stats error:', e);
    res.status(500).json({ error: 'server_error' });
  }
});

router.post('/generate', (req, res) => {
  try {
    const count = req.body.count || 1;
    const months = req.body.months || 3;
    const comment = req.body.comment || '';
    const durationMs = req.body.duration_ms || (months * 30 * 24 * 60 * 60 * 1000);
    const expiresAt = Date.now() + durationMs;
    const keys = [];
    for (let i = 0; i < count; i++) {
      const key = generateKey();
      queryRun('INSERT OR IGNORE INTO activations (key_hash, key_plain, comment, expires_at, duration_ms) VALUES (?, ?, ?, ?, ?)',
        [hashKey(key), key, comment, expiresAt, durationMs]);
      keys.push(key);
    }
    res.json({ keys, expiresAt, count: keys.length });
  } catch (e) {
    console.error('Generate error:', e);
    res.status(500).json({ error: 'server_error' });
  }
});

router.get('/keys', (req, res) => {
  const row = queryOne('SELECT COUNT(*) as cnt FROM activations');
  res.json({ count: row.cnt });
});

router.get('/activations', (req, res) => {
  const activations = queryAll('SELECT id, key_plain, comment, device_id, activated_at, expires_at, duration_ms, used FROM activations ORDER BY id DESC LIMIT 100');
  res.json({ activations });
});

router.get('/keys-list', (req, res) => {
  const keys = queryAll('SELECT id, key_plain, comment, device_id, activated_at, expires_at, duration_ms, used FROM activations ORDER BY id DESC');
  const now = Date.now();
  keys.forEach(row => {
    row.days_remaining = row.expires_at ? Math.max(0, Math.floor((row.expires_at - now) / 86400000)) : null;
    row.status = !row.used ? 'unused' : (now >= row.expires_at ? 'expired' : 'active');
  });
  res.json({ keys });
});

router.post('/deactivate', (req, res) => {
  const { key, key_hash } = req.body;
  const kh = key_hash || (key ? hashKey(key) : null);
  if (!kh) return res.json({ error: 'missing_key' });
  queryRun('UPDATE activations SET used = 0, device_id = NULL, activated_at = NULL, expires_at = NULL WHERE key_hash = ?', [kh]);
  res.json({ deactivated: true });
});

router.post('/reactivate', (req, res) => {
  const { key, key_hash, deviceId } = req.body;
  const kh = key_hash || (key ? hashKey(key) : null);
  if (!kh) return res.json({ error: 'missing_key' });
  const existing = queryOne('SELECT duration_ms FROM activations WHERE key_hash = ?', [kh]);
  if (!existing) return res.json({ error: 'key_not_found' });
  const now = Date.now();
  const duration = existing.duration_ms || 7776000000;
  const expiresAt = now + duration;
  queryRun('UPDATE activations SET used = 1, device_id = ?, activated_at = ?, expires_at = ? WHERE key_hash = ?',
    [deviceId || 'manual', now, expiresAt, kh]);
  res.json({ reactivated: true, expiresAt });
});

router.post('/expire-key', (req, res) => {
  const { key, key_hash } = req.body;
  const kh = key_hash || (key ? hashKey(key) : null);
  if (!kh) return res.json({ error: 'missing_key' });
  queryRun('UPDATE activations SET expires_at = ? WHERE key_hash = ?', [Date.now() - 1, kh]);
  res.json({ expired: true });
});

router.post('/clear', (req, res) => {
  queryRun('DELETE FROM activations');
  res.json({ cleared: true });
});

router.post('/block-device', (req, res) => {
  const { deviceId } = req.body;
  if (!deviceId) return res.json({ error: 'missing_device_id' });
  queryRun('INSERT OR IGNORE INTO blocked_devices (device_id, blocked_at) VALUES (?, ?)', [deviceId, Date.now()]);
  res.json({ blocked: true, deviceId });
});

router.post('/unblock-device', (req, res) => {
  const { deviceId } = req.body;
  if (!deviceId) return res.json({ error: 'missing_device_id' });
  queryRun('DELETE FROM blocked_devices WHERE device_id = ?', [deviceId]);
  res.json({ unblocked: true, deviceId });
});

router.get('/blocked-devices', (req, res) => {
  const devices = queryAll('SELECT * FROM blocked_devices');
  res.json({ devices });
});

router.post('/set-comment', (req, res) => {
  const { key, key_hash, comment } = req.body;
  const kh = key_hash || (key ? hashKey(key) : null);
  if (!kh) return res.json({ error: 'missing_key' });
  queryRun('UPDATE activations SET comment = ? WHERE key_hash = ?', [comment || '', kh]);
  res.json({ updated: true });
});

router.post('/kick', (req, res) => {
  const { key, key_hash } = req.body;
  const kh = key_hash || (key ? hashKey(key) : null);
  if (!kh) return res.json({ error: 'missing_key' });
  queryRun('DELETE FROM activations WHERE key_hash = ?', [kh]);
  res.json({ kicked: true });
});

module.exports = router;
