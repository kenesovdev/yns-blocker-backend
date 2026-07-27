const { Router } = require('express');
const { adminAuth } = require('../middleware/auth');
const { queryOne, queryRun, queryAll } = require('../models/db');
const { hashKey, generateKey } = require('../utils/crypto');

const router = Router();
router.use(adminAuth);

router.post('/generate', (req, res) => {
  try {
    const count = req.body.count || 1;
    const months = req.body.months || 3;
    const durationMs = req.body.duration_ms || (months * 30 * 24 * 60 * 60 * 1000);
    const expiresAt = Date.now() + durationMs;
    const keys = [];

    for (let i = 0; i < count; i++) {
      const key = generateKey();
      queryRun('INSERT OR IGNORE INTO activations (key_hash, expires_at, duration_ms) VALUES (?, ?, ?)',
        [hashKey(key), expiresAt, durationMs]);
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
  const activations = queryAll('SELECT * FROM activations ORDER BY id DESC LIMIT 100');
  res.json({ activations });
});

router.get('/keys-list', (req, res) => {
  const keys = queryAll('SELECT * FROM activations ORDER BY id DESC');
  const now = Date.now();
  keys.forEach(row => {
    row.days_remaining = row.expires_at ? Math.max(0, Math.floor((row.expires_at - now) / 86400000)) : null;
    row.status = !row.used ? 'unused' : (now >= row.expires_at ? 'expired' : 'active');
  });
  res.json({ keys });
});

router.post('/deactivate', (req, res) => {
  const { key } = req.body;
  if (!key) return res.json({ error: 'missing_key' });
  queryRun('UPDATE activations SET used = 0, device_id = NULL, activated_at = NULL, expires_at = NULL WHERE key_hash = ?',
    [hashKey(key)]);
  res.json({ deactivated: true });
});

router.post('/reactivate', (req, res) => {
  const { key, deviceId } = req.body;
  if (!key) return res.json({ error: 'missing_key' });
  const existing = queryOne('SELECT duration_ms FROM activations WHERE key_hash = ?', [hashKey(key)]);
  if (!existing) return res.json({ error: 'key_not_found' });
  const now = Date.now();
  const duration = existing.duration_ms || 7776000000;
  const expiresAt = now + duration;
  queryRun('UPDATE activations SET used = 1, device_id = ?, activated_at = ?, expires_at = ? WHERE key_hash = ?',
    [deviceId || 'manual', now, expiresAt, hashKey(key)]);
  res.json({ reactivated: true, expiresAt });
});

router.post('/expire-key', (req, res) => {
  const { key } = req.body;
  if (!key) return res.json({ error: 'missing_key' });
  queryRun('UPDATE activations SET expires_at = ? WHERE key_hash = ?', [Date.now() - 1, hashKey(key)]);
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

router.post('/kick', (req, res) => {
  const { key } = req.body;
  if (!key) return res.json({ error: 'missing_key' });
  queryRun('DELETE FROM activations WHERE key_hash = ?', [hashKey(key)]);
  res.json({ kicked: true });
});

module.exports = router;
