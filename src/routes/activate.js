const { Router } = require('express');
const { queryOne, queryRun } = require('../models/db');
const { hashKey } = require('../utils/crypto');

const router = Router();

router.post('/activate', (req, res) => {
  try {
    const { key, deviceId } = req.body;
    if (!key || !deviceId) {
      return res.json({ valid: false, error: 'missing_fields' });
    }

    const blocked = queryOne('SELECT * FROM blocked_devices WHERE device_id = ?', [deviceId]);
    if (blocked) return res.json({ valid: false, error: 'device_blocked' });

    const keyHash = hashKey(key);
    const existing = queryOne('SELECT * FROM activations WHERE key_hash = ?', [keyHash]);

    if (!existing) return res.json({ valid: false, error: 'invalid_key' });
    if (existing.used) return res.json({ valid: false, error: 'already_used' });

    const now = Date.now();
    const expiresAt = existing.duration_ms ? now + existing.duration_ms : existing.expires_at;
    queryRun('UPDATE activations SET device_id = ?, activated_at = ?, used = 1, expires_at = ? WHERE key_hash = ?',
      [deviceId, now, expiresAt, keyHash]);

    res.json({ valid: true, expiresAt });
  } catch (e) {
    console.error('Activate error:', e);
    res.status(500).json({ valid: false, error: 'server_error' });
  }
});

router.post('/validate', (req, res) => {
  try {
    const { deviceId } = req.body;
    if (!deviceId) return res.json({ valid: false, error: 'missing_device_id' });

    const blocked = queryOne('SELECT * FROM blocked_devices WHERE device_id = ?', [deviceId]);
    if (blocked) return res.json({ valid: false, error: 'device_blocked' });

    const activation = queryOne('SELECT * FROM activations WHERE device_id = ? AND used = 1', [deviceId]);
    if (!activation) return res.json({ valid: false, error: 'not_found' });
    if (Date.now() >= activation.expires_at) return res.json({ valid: false, error: 'expired' });

    res.json({ valid: true, expiresAt: activation.expires_at });
  } catch (e) {
    console.error('Validate error:', e);
    res.status(500).json({ valid: false, error: 'server_error' });
  }
});

module.exports = router;
