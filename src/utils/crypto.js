const crypto = require('crypto');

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

module.exports = { hashKey, generateKey };
