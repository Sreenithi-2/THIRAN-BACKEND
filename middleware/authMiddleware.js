const jwt = require('jsonwebtoken');
const dotenv = require('dotenv');

dotenv.config();

const JWT_SECRET = process.env.JWT_SECRET || 'thiran_fallback_jwt_secret_key_2026';

// In-memory token revocation list for invalidated logout sessions
const revokedTokens = new Set();

function revokeToken(token) {
  if (token) {
    revokedTokens.add(token);
  }
}

function isTokenRevoked(token) {
  return revokedTokens.has(token);
}

/**
 * Authentication Middleware
 * Validates JWT Bearer token from Authorization header
 */
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  
  if (!authHeader) {
    return res.status(401).json({
      success: false,
      message: 'Access denied. No authorization header provided.'
    });
  }

  // Header format should be: Bearer <token>
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return res.status(401).json({
      success: false,
      message: 'Invalid authorization format. Format must be "Bearer <token>".'
    });
  }

  const token = parts[1];

  // Check if token was invalidated by logout
  if (isTokenRevoked(token)) {
    return res.status(401).json({
      success: false,
      message: 'Session has been invalidated (Logged out). Please log in again.'
    });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    req.token = token;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Authentication token has expired. Please log in again.'
      });
    }
    return res.status(401).json({
      success: false,
      message: 'Invalid authentication token.'
    });
  }
}

module.exports = authenticateToken;
module.exports.revokeToken = revokeToken;
module.exports.isTokenRevoked = isTokenRevoked;
