const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const authenticateToken = require('../middleware/authMiddleware');

// User Registration
router.post('/register', authController.register);

// User Login
router.post('/login', authController.login);

// Get Authenticated User Details (Protected)
router.get('/me', authenticateToken, authController.getMe);

// User Logout & Session Invalidation
router.post('/logout', authController.logout);

module.exports = router;
