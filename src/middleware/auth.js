const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'admin_token_change_me';

function adminAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${ADMIN_TOKEN}`) {
    return res.status(403).json({ error: 'forbidden' });
  }
  next();
}

module.exports = { adminAuth };
