const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { DESIGNATIONS } = require('../models/User');
const { requireUser } = require('../middleware/auth');

const router = express.Router();
const BCRYPT_COST = 10;
const JWT_EXPIRES_IN = '7d';

function signUserToken(user) {
  return jwt.sign(
    {
      role: 'user',
      sub: String(user._id),
      designation: user.designation || 'sales',
    },
    process.env.JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

function parseDesignation(value) {
  const designation = value ? String(value).trim().toLowerCase() : 'sales';
  if (!DESIGNATIONS.includes(designation)) {
    return null;
  }
  return designation;
}

function isDuplicatePhoneError(err) {
  return err && err.code === 11000 && err.keyPattern && err.keyPattern.phone;
}

/** POST /api/users/register — public self-registration (pending approval) */
router.post('/register', async (req, res) => {
  try {
    const { name, phone, email, dob, password, designation } = req.body;

    if (!name || !phone || !password) {
      return res.status(400).json({
        message: 'name, phone, and password are required',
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
      approvalStatus: 'pending',
    });

    return res.status(201).json({
      message:
        'Registration successful. Your account must be approved by an administrator before sign-in.',
      user: user.toSafeObject(),
    });
  } catch (err) {
    if (isDuplicatePhoneError(err)) {
      return res.status(409).json({ message: 'Phone number already registered' });
    }
    console.error('register error:', err);
    return res.status(500).json({ message: 'Registration failed' });
  }
});

/** POST /api/users/login — phone + password */
router.post('/login', async (req, res) => {
  try {
    const { phone, password } = req.body;

    if (!phone || !password) {
      return res.status(400).json({ message: 'phone and password are required' });
    }

    const user = await User.findOne({ phone: String(phone).trim() }).select('+password');
    if (!user) {
      return res.status(404).json({
        message: 'Phone number is not registered',
        code: 'PHONE_NOT_REGISTERED',
      });
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      return res.status(401).json({
        message: 'Invalid password',
        code: 'INVALID_PASSWORD',
      });
    }

    const status = User.getEffectiveApprovalStatus(user);
    if (status === 'pending') {
      return res.status(403).json({
        message: 'Your account is pending admin approval',
        code: 'PENDING_APPROVAL',
        approvalStatus: 'pending',
      });
    }
    if (status === 'rejected') {
      return res.status(403).json({
        message: 'Your account has been rejected',
        code: 'REJECTED',
        approvalStatus: 'rejected',
      });
    }

    const token = signUserToken(user);
    return res.json({
      message: 'Login successful',
      token,
      user: user.toSafeObject(),
    });
  } catch (err) {
    console.error('login error:', err);
    return res.status(500).json({ message: 'Login failed' });
  }
});

/** GET /api/users/me */
router.get('/me', requireUser, async (req, res) => {
  return res.json({ user: req.user.toSafeObject() });
});

/** PUT /api/users/me */
router.put('/me', requireUser, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const { name, phone, email, dob } = req.body;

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

    await user.save();
    return res.json({
      message: 'Profile updated',
      user: user.toSafeObject(),
    });
  } catch (err) {
    if (isDuplicatePhoneError(err)) {
      return res.status(409).json({ message: 'Phone number already registered' });
    }
    console.error('update profile error:', err);
    return res.status(500).json({ message: 'Failed to update profile' });
  }
});

/** PUT /api/users/me/password */
router.put('/me/password', requireUser, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: 'currentPassword and newPassword are required' });
    }

    if (String(newPassword).length < 4) {
      return res.status(400).json({ message: 'New password must be at least 4 characters' });
    }

    const user = await User.findById(req.user._id).select('+password');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const match = await bcrypt.compare(String(currentPassword), user.password);
    if (!match) {
      return res.status(401).json({ message: 'Current password is incorrect' });
    }

    user.password = await bcrypt.hash(String(newPassword), BCRYPT_COST);
    await user.save();

    return res.json({ message: 'Password updated successfully' });
  } catch (err) {
    console.error('change password error:', err);
    return res.status(500).json({ message: 'Failed to change password' });
  }
});

module.exports = router;
