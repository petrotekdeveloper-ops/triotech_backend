const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { APPROVAL_STATUSES, DESIGNATIONS } = require('../models/User');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();
const BCRYPT_COST = 10;
const JWT_EXPIRES_IN = '7d';

function getAdminCredentials() {
  return {
    username: process.env.ADMIN_USERNAME || process.env.admin_username,
    password: process.env.ADMIN_PASSWORD || process.env.admin_password,
  };
}

function isDuplicatePhoneError(err) {
  return err && err.code === 11000 && err.keyPattern && err.keyPattern.phone;
}

function isApprovalOnlyBody(body) {
  const keys = Object.keys(body || {});
  return keys.length === 1 && keys[0] === 'approvalStatus';
}

function parseDesignation(value, fallback = 'sales') {
  const designation = value ? String(value).trim().toLowerCase() : fallback;
  if (!DESIGNATIONS.includes(designation)) {
    return null;
  }
  return designation;
}

/** POST /api/admin/login */
router.post('/login', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ message: 'Username and password are required' });
  }

  const { username: adminUsername, password: adminPassword } = getAdminCredentials();

  if (!adminUsername || !adminPassword) {
    return res.status(500).json({ message: 'Admin credentials are not configured' });
  }

  if (username !== adminUsername || password !== adminPassword) {
    return res.status(401).json({ message: 'Invalid credentials' });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(500).json({ message: 'JWT_SECRET is not configured' });
  }

  const token = jwt.sign({ role: 'admin', sub: 'admin' }, process.env.JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN,
  });

  return res.json({ message: 'Login successful', token });
});

/** GET /api/admin/me */
router.get('/me', requireAdmin, (req, res) => {
  const { username } = getAdminCredentials();
  return res.json({
    role: req.auth.role,
    sub: req.auth.sub,
    username,
    name: 'Administrator',
  });
});

/** PUT /api/admin/me/password */
router.put('/me/password', requireAdmin, (req, res) => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ message: 'currentPassword and newPassword are required' });
  }

  if (String(newPassword).length < 4) {
    return res.status(400).json({ message: 'New password must be at least 4 characters' });
  }

  const { password: adminPassword } = getAdminCredentials();
  if (currentPassword !== adminPassword) {
    return res.status(401).json({ message: 'Current password is incorrect' });
  }

  process.env.ADMIN_PASSWORD = String(newPassword);
  process.env.admin_password = String(newPassword);

  return res.json({
    message: 'Password updated for this server session. Update ADMIN_PASSWORD in .env to persist after restart.',
  });
});

/** GET /api/admin/users — newest first; ?approvalStatus=pending to filter */
router.get('/users', requireAdmin, async (req, res) => {
  try {
    const filter = {};
    if (req.query.approvalStatus) {
      if (!APPROVAL_STATUSES.includes(req.query.approvalStatus)) {
        return res.status(400).json({
          message: 'approvalStatus must be pending, approved, or rejected',
        });
      }
      filter.approvalStatus = req.query.approvalStatus;
    }

    const users = await User.find(filter).sort({ createdAt: -1 });
    return res.json({ users: users.map((u) => u.toSafeObject()) });
  } catch (err) {
    console.error('admin list users error:', err);
    return res.status(500).json({ message: 'Failed to list users' });
  }
});

/** GET /api/admin/users/pending — registration approval queue */
router.get('/users/pending', requireAdmin, async (req, res) => {
  try {
    const users = await User.find({ approvalStatus: 'pending' }).sort({ createdAt: -1 });
    return res.json({ users: users.map((u) => u.toSafeObject()) });
  } catch (err) {
    console.error('admin pending users error:', err);
    return res.status(500).json({ message: 'Failed to list pending users' });
  }
});

// Daily sales oversight (must be before /users/:id)
router.use(require('./adminSales'));
router.use('/quotations', require('./quotations').adminRouter);

/** GET /api/admin/users/:id */
router.get('/users/:id', requireAdmin, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    return res.json({ user: user.toSafeObject() });
  } catch (err) {
    console.error('admin get user error:', err);
    return res.status(500).json({ message: 'Failed to get user' });
  }
});

/**
 * PUT /api/admin/users/:id/approval
 * Body: { "status": "approved" | "rejected" }
 * Admin verifies a registration so the user can (or cannot) log in.
 */
router.put('/users/:id/approval', requireAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    if (status !== 'approved' && status !== 'rejected') {
      return res.status(400).json({
        message: 'status must be approved or rejected',
      });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    user.approvalStatus = status;
    await user.save();

    return res.json({
      message:
        status === 'approved'
          ? 'User approved. They can now log in.'
          : 'User rejected. They cannot log in.',
      user: user.toSafeObject(),
    });
  } catch (err) {
    console.error('admin approval error:', err);
    return res.status(500).json({ message: 'Failed to update approval status' });
  }
});

/** POST /api/admin/users — create approved user */
router.post('/users', requireAdmin, async (req, res) => {
  try {
    const { name, phone, email, dob, password, approvalStatus, designation } = req.body;

    if (!name || !phone || !password) {
      return res.status(400).json({
        message: 'name, phone, and password are required',
      });
    }

    const status = approvalStatus || 'approved';
    if (!APPROVAL_STATUSES.includes(status)) {
      return res.status(400).json({
        message: 'approvalStatus must be pending, approved, or rejected',
      });
    }

    const parsedDesignation = parseDesignation(designation);
    if (!parsedDesignation) {
      return res.status(400).json({
        message: 'designation must be sales or production',
      });
    }

    const hashed = await bcrypt.hash(password, BCRYPT_COST);

    const user = await User.create({
      name: String(name).trim(),
      phone: String(phone).trim(),
      email: email ? String(email).trim() : undefined,
      dob: dob || undefined,
      designation: parsedDesignation,
      password: hashed,
      approvalStatus: status,
    });

    return res.status(201).json({
      message: 'User created',
      user: user.toSafeObject(),
    });
  } catch (err) {
    if (isDuplicatePhoneError(err)) {
      return res.status(409).json({ message: 'Phone number already registered' });
    }
    console.error('admin create user error:', err);
    return res.status(500).json({ message: 'Failed to create user' });
  }
});

/** PUT /api/admin/users/:id */
router.put('/users/:id', requireAdmin, async (req, res) => {
  try {
    const user = await User.findById(req.params.id).select('+password');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Quick approve / status-only update
    if (isApprovalOnlyBody(req.body)) {
      const { approvalStatus } = req.body;
      if (!APPROVAL_STATUSES.includes(approvalStatus)) {
        return res.status(400).json({
          message: 'approvalStatus must be pending, approved, or rejected',
        });
      }
      user.approvalStatus = approvalStatus;
      await user.save();
      return res.json({
        message: `User approvalStatus set to ${approvalStatus}`,
        user: user.toSafeObject(),
      });
    }

    const { name, phone, email, dob, password, approvalStatus, designation } = req.body;

    if (name !== undefined) {
      if (!String(name).trim()) {
        return res.status(400).json({ message: 'name cannot be empty' });
      }
      user.name = String(name).trim();
    }

    if (phone !== undefined) {
      if (!String(phone).trim()) {
        return res.status(400).json({ message: 'phone cannot be empty' });
      }
      user.phone = String(phone).trim();
    }

    if (email !== undefined) {
      user.email = email ? String(email).trim() : undefined;
    }

    if (dob !== undefined) {
      user.dob = dob || undefined;
    }

    if (approvalStatus !== undefined) {
      if (!APPROVAL_STATUSES.includes(approvalStatus)) {
        return res.status(400).json({
          message: 'approvalStatus must be pending, approved, or rejected',
        });
      }
      user.approvalStatus = approvalStatus;
    }

    if (password !== undefined) {
      if (!password) {
        return res.status(400).json({ message: 'password cannot be empty' });
      }
      user.password = await bcrypt.hash(password, BCRYPT_COST);
    }

    if (designation !== undefined) {
      const parsedDesignation = parseDesignation(designation, user.designation);
      if (!parsedDesignation) {
        return res.status(400).json({
          message: 'designation must be sales or production',
        });
      }
      user.designation = parsedDesignation;
    }

    await user.save();
    return res.json({
      message: 'User updated',
      user: user.toSafeObject(),
    });
  } catch (err) {
    if (isDuplicatePhoneError(err)) {
      return res.status(409).json({ message: 'Phone number already registered' });
    }
    console.error('admin update user error:', err);
    return res.status(500).json({ message: 'Failed to update user' });
  }
});

/** DELETE /api/admin/users/:id */
router.delete('/users/:id', requireAdmin, async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    return res.json({ message: 'User deleted', id: req.params.id });
  } catch (err) {
    console.error('admin delete user error:', err);
    return res.status(500).json({ message: 'Failed to delete user' });
  }
});

module.exports = router;
