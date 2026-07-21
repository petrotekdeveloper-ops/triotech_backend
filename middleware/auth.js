const jwt = require('jsonwebtoken');
const User = require('../models/User');

function getBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

function verifyToken(token) {
  if (!process.env.JWT_SECRET) {
    const err = new Error('JWT_SECRET is not configured');
    err.status = 500;
    throw err;
  }
  return jwt.verify(token, process.env.JWT_SECRET);
}

async function loadApprovedUser(userId) {
  const user = await User.findById(userId);
  if (!user) {
    const err = new Error('User not found');
    err.status = 401;
    throw err;
  }

  const status = User.getEffectiveApprovalStatus(user);
  if (status !== 'approved') {
    const err = new Error('Account is not approved');
    err.status = 403;
    err.code = 'NOT_APPROVED';
    throw err;
  }

  return user;
}

async function requireUser(req, res, next) {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ message: 'Authorization token required' });
    }

    const payload = verifyToken(token);
    if (payload.role !== 'user') {
      return res.status(403).json({ message: 'User access required' });
    }

    const user = await loadApprovedUser(payload.sub);
    req.user = user;
    req.auth = payload;
    return next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }
    return res.status(err.status || 500).json({
      message: err.message || 'Authentication failed',
      code: err.code,
    });
  }
}

/** Sales users only (same as requireUser in this product — designation is always sales). */
async function requireSales(req, res, next) {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ message: 'Authorization token required' });
    }

    const payload = verifyToken(token);
    if (payload.role !== 'user') {
      return res.status(403).json({ message: 'Sales access required' });
    }

    const user = await loadApprovedUser(payload.sub);
    if (user.designation !== 'sales') {
      return res.status(403).json({ message: 'Sales access required' });
    }

    req.user = user;
    req.salesUser = user;
    req.auth = payload;
    return next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }
    return res.status(err.status || 500).json({
      message: err.message || 'Authentication failed',
      code: err.code,
    });
  }
}

function requireAdmin(req, res, next) {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ message: 'Authorization token required' });
    }

    const payload = verifyToken(token);
    if (payload.role !== 'admin') {
      return res.status(403).json({ message: 'Admin access required' });
    }

    req.auth = payload;
    return next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }
    return res.status(err.status || 500).json({
      message: err.message || 'Authentication failed',
    });
  }
}

/** Production users only. */
async function requireProduction(req, res, next) {
  try {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ message: 'Authorization token required' });
    }

    const payload = verifyToken(token);
    if (payload.role !== 'user') {
      return res.status(403).json({ message: 'Production access required' });
    }

    const user = await loadApprovedUser(payload.sub);
    if (user.designation !== 'production') {
      return res.status(403).json({ message: 'Production access required' });
    }

    req.user = user;
    req.productionUser = user;
    req.auth = payload;
    return next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }
    return res.status(err.status || 500).json({
      message: err.message || 'Authentication failed',
      code: err.code,
    });
  }
}

module.exports = {
  requireUser,
  requireSales,
  requireProduction,
  requireAdmin,
};
