const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const db = require('./db');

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
  const uuid = crypto.randomUUID();
  const hmac = crypto.createHmac('sha256', MASTER_SECRET).update(uuid).digest();
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  let num = BigInt('0x' + hmac.toString('hex'));
  let result = '';
  for (let i = 0; i < 10; i++) {
    result = chars[Number(num % 62n)] + result;
    num /= 62n;
  }
  return result;
}

app.post('/api/activate', (req, res) => {
  try {
    const { key, deviceId } = req.body;
    if (!key || !deviceId) {
      return res.json({ valid: false, error: 'missing_fields' });
    }

    const keyHash = hashKey(key);
    const existing = db.prepare('SELECT * FROM activations WHERE key_hash = ?').get(keyHash);

    if (!existing) {
      return res.json({ valid: false, error: 'invalid_key' });
    }

    if (existing.used) {
      return res.json({ valid: false, error: 'already_used' });
    }

    const now = Date.now();
    db.prepare('UPDATE activations SET device_id = ?, activated_at = ?, used = 1 WHERE key_hash = ?')
      .run(deviceId, now, keyHash);

    res.json({ valid: true, expiresAt: existing.expires_at });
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

    const activation = db.prepare('SELECT * FROM activations WHERE device_id = ? AND used = 1').get(deviceId);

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
    const expiresAt = Date.now() + months * 30 * 24 * 60 * 60 * 1000;

    const keys = [];
    const insert = db.prepare('INSERT OR IGNORE INTO activations (key_hash, expires_at) VALUES (?, ?)');

    const tx = db.transaction(() => {
      for (let i = 0; i < count; i++) {
        const key = generateKey();
        const keyHash = hashKey(key);
        insert.run(keyHash, expiresAt);
        keys.push(key);
      }
    });

    tx();

    res.json({ keys, expiresAt, count: keys.length });
  } catch (e) {
    console.error('Generate error:', e);
    res.status(500).json({ error: 'server_error' });
  }
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});
