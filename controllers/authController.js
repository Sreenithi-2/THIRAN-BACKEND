const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const User = require('../models/User');
const { pool } = require('../config/db');
const { ensureMongoConnected, isMongoNetworkError } = require('../config/mongodb');
const { revokeToken } = require('../middleware/authMiddleware');

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET || 'thiran_fallback_jwt_secret_key_2026';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function shouldUseMongoPrimary() {
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim()) || process.env.NODE_ENV === 'production';
}

function formatSafeUser(userDoc) {
  const nameVal = userDoc.name || userDoc.full_name || 'Student';
  const roleVal = userDoc.role || 'student';
  const createdVal = userDoc.createdAt || userDoc.created_at || new Date();
  const idVal = userDoc._id ? userDoc._id.toString() : (userDoc.id || '').toString();

  return {
    id: idVal,
    _id: idVal,
    name: nameVal,
    full_name: nameVal,
    email: userDoc.email,
    phone: userDoc.phone || null,
    role: roleVal,
    createdAt: createdVal,
    created_at: createdVal
  };
}

/**
 * Register a new user
 * POST /api/auth/register
 */
async function register(req, res) {
  try {
    const { name, full_name, email, phone, password, confirm_password, role } = req.body;
    const rawName = name || full_name;

    // 1. Validate required fields
    if (!rawName || !email || !password || !confirm_password) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, password, and confirm_password are required.'
      });
    }

    const trimmedName = rawName.trim();
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedPhone = phone ? phone.trim() : null;
    // Security Audit: Prevent privilege escalation. Public registration can only assign 'student' or 'instructor'.
    const requestedRole = role ? role.trim().toLowerCase() : 'student';
    const userRole = requestedRole === 'instructor' ? 'instructor' : 'student';

    if (trimmedName.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Name must be at least 2 characters long.'
      });
    }

    // 2. Validate email format
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address.'
      });
    }

    // 3. Validate password length
    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.'
      });
    }

    // 4. Validate confirm_password (if provided by client form)
    const checkConfirm = typeof confirm_password !== 'undefined' 
      ? confirm_password 
      : (typeof req.body.confirmPassword !== 'undefined' ? req.body.confirmPassword : password);

    if (password !== checkConfirm) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match.'
      });
    }

    // 5. MongoDB Primary Storage (Required in production; no in-memory fallback)
    if (shouldUseMongoPrimary()) {
      const isMongoReady = await ensureMongoConnected();
      if (!isMongoReady) {
        return res.status(503).json({
          success: false,
          message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
        });
      }

      const existingUser = await User.findOne({ email: trimmedEmail });
      if (existingUser) {
        return res.status(409).json({
          success: false,
          message: 'An account with this email address already exists.'
        });
      }

      const saltRounds = 10;
      const hashedPassword = await bcrypt.hash(password, saltRounds);

      const newUser = await User.create({
        name: trimmedName,
        full_name: trimmedName,
        email: trimmedEmail,
        phone: trimmedPhone,
        password: hashedPassword,
        role: userRole,
        createdAt: new Date(),
        created_at: new Date()
      });

      return res.status(201).json({
        success: true,
        message: 'User registered successfully in MongoDB.',
        user: formatSafeUser(newUser)
      });
    }

    // Secondary / Legacy Fallback (MySQL / Memory Pool)
    const [existingUsers] = await pool.query(
      'SELECT id FROM users WHERE email = ? LIMIT 1',
      [trimmedEmail]
    );

    if (existingUsers.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email address already exists.'
      });
    }

    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    const [result] = await pool.query(
      'INSERT INTO users (full_name, email, phone, password, role) VALUES (?, ?, ?, ?, ?)',
      [trimmedName, trimmedEmail, trimmedPhone, hashedPassword, userRole]
    );

    const newUserId = result.insertId;
    const [newUsers] = await pool.query(
      'SELECT id, full_name, email, phone, role, created_at FROM users WHERE id = ?',
      [newUserId]
    );

    const safeUser = newUsers[0];

    return res.status(201).json({
      success: true,
      message: 'User registered successfully.',
      user: {
        id: safeUser.id,
        _id: safeUser.id.toString(),
        name: safeUser.full_name,
        full_name: safeUser.full_name,
        email: safeUser.email,
        phone: safeUser.phone,
        role: safeUser.role || userRole,
        created_at: safeUser.created_at,
        createdAt: safeUser.created_at
      }
    });
  } catch (error) {
    console.error('[Registration Error]', error);
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email address already exists.'
      });
    }
    if (isMongoNetworkError(error)) {
      return res.status(503).json({
        success: false,
        message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
      });
    }
    return res.status(500).json({
      success: false,
      message: 'Server error occurred during user registration.',
      error: error.message
    });
  }
}

/**
 * Log in an existing user
 * POST /api/auth/login
 */
async function login(req, res) {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.'
      });
    }

    const trimmedEmail = email.trim().toLowerCase();

    // 1. MongoDB Primary Authentication (Required in production; no in-memory fallback)
    if (shouldUseMongoPrimary()) {
      const isMongoReady = await ensureMongoConnected();
      if (!isMongoReady) {
        return res.status(503).json({
          success: false,
          message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
        });
      }

      const user = await User.findOne({ email: trimmedEmail });
      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Invalid email or password.'
        });
      }

      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (!isPasswordValid) {
        return res.status(401).json({
          success: false,
          message: 'Invalid email or password.'
        });
      }

      const tokenPayload = {
        id: user._id.toString(),
        email: user.email,
        name: user.name || user.full_name,
        full_name: user.full_name || user.name,
        role: user.role || 'student'
      };

      const token = jwt.sign(tokenPayload, JWT_SECRET, {
        expiresIn: JWT_EXPIRES_IN
      });

      return res.status(200).json({
        success: true,
        message: 'Login successful.',
        token,
        user: formatSafeUser(user)
      });
    }

    // 2. Secondary / Legacy Fallback (MySQL / Memory Pool)
    const [users] = await pool.query(
      'SELECT id, full_name, email, phone, password, role, created_at FROM users WHERE email = ? LIMIT 1',
      [trimmedEmail]
    );

    if (users.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    const user = users[0];
    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    const tokenPayload = {
      id: user.id,
      email: user.email,
      name: user.full_name,
      full_name: user.full_name,
      role: user.role || 'student'
    };

    const token = jwt.sign(tokenPayload, JWT_SECRET, {
      expiresIn: JWT_EXPIRES_IN
    });

    const safeUser = {
      id: user.id,
      _id: user.id.toString(),
      name: user.full_name,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      role: user.role || 'student',
      created_at: user.created_at,
      createdAt: user.created_at
    };

    return res.status(200).json({
      success: true,
      message: 'Login successful.',
      token,
      user: safeUser
    });
  } catch (error) {
    console.error('[Login Error]', error);
    if (isMongoNetworkError(error)) {
      return res.status(503).json({
        success: false,
        message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
      });
    }
    return res.status(500).json({
      success: false,
      message: 'Server error occurred during login.',
      error: error.message
    });
  }
}

/**
 * Get current authenticated user details
 * GET /api/auth/me (Protected by authenticateToken)
 */
async function getMe(req, res) {
  try {
    const userId = req.user && req.user.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: User authentication required.'
      });
    }

    // 1. Try MongoDB if configured or in production
    if (shouldUseMongoPrimary()) {
      const isMongoReady = await ensureMongoConnected();
      if (!isMongoReady) {
        return res.status(503).json({
          success: false,
          message: 'Database Unavailable: MongoDB Atlas is currently not connected.'
        });
      }

      if (mongoose.Types.ObjectId.isValid(userId)) {
        const user = await User.findById(userId).select('-password');
        if (user) {
          return res.status(200).json({
            success: true,
            user: formatSafeUser(user)
          });
        }
      }
      return res.status(404).json({
        success: false,
        message: 'User not found in MongoDB Atlas.'
      });
    }

    // 2. Try MySQL / Fallback Store
    const [users] = await pool.query(
      'SELECT id, full_name, email, phone, role, created_at FROM users WHERE id = ?',
      [userId]
    );

    if (users.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'User not found.'
      });
    }

    const user = users[0];

    return res.status(200).json({
      success: true,
      user: {
        id: user.id,
        _id: user.id.toString(),
        name: user.full_name,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        role: user.role || 'student',
        created_at: user.created_at,
        createdAt: user.created_at
      }
    });
  } catch (error) {
    console.error('[GetMe Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Server error occurred while fetching user profile.',
      error: error.message
    });
  }
}

/**
 * Logout and invalidate session/token
 * POST /api/auth/logout
 */
async function logout(req, res) {
  try {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      revokeToken(token);
    } else if (req.token) {
      revokeToken(req.token);
    }

    return res.status(200).json({
      success: true,
      message: 'Logged out successfully. Session invalidated.'
    });
  } catch (error) {
    console.error('[Logout Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Server error occurred during logout.',
      error: error.message
    });
  }
}

module.exports = {
  register,
  login,
  getMe,
  logout
};
