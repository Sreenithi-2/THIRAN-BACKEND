// Configure DNS resolution before Mongoose or MongoDB driver initiates connections
require('./dns');

const path = require('path');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

let isConnected = false;
let connectionError = null;
let listenersAttached = false;

function attachConnectionListeners() {
  if (listenersAttached) return;

  mongoose.connection.on('connected', () => {
    isConnected = true;
    connectionError = null;
    const dbName = process.env.MONGODB_DB_NAME || 'thiran_db';
    console.log(`[MongoDB Atlas] Successfully connected to database '${dbName}'.`);
  });

  mongoose.connection.on('error', (err) => {
    isConnected = false;
    connectionError = err.message;
    console.error('[MongoDB Atlas Error]', err.message);
  });

  mongoose.connection.on('disconnected', () => {
    isConnected = false;
    console.warn('[MongoDB Atlas] Disconnected from cluster.');
  });

  listenersAttached = true;
}

/**
 * Connect to MongoDB Atlas / Local MongoDB
 */
async function connectMongoDB(customUri = null) {
  attachConnectionListeners();

  const uri = customUri || process.env.MONGODB_URI;

  if (!uri) {
    const msg = 'MONGODB_URI is not defined in environment variables. Configure backend/.env with your MongoDB Atlas connection string.';
    connectionError = msg;
    console.warn(`[MongoDB Warning] ${msg}`);
    return false;
  }

  // If URI contains placeholder credentials, notify without waiting on network timeout
  if (uri.includes('<username>') || uri.includes('<password>')) {
    const msg = 'MONGODB_URI contains placeholder credentials (<username>:<password>). Configure your live MongoDB Atlas connection string in backend/.env.';
    connectionError = msg;
    console.warn(`[MongoDB Notice] ${msg}`);
    return false;
  }

  // If already connected, return true
  if (mongoose.connection.readyState === 1) {
    isConnected = true;
    connectionError = null;
    return true;
  }

  try {
    const options = {
      dbName: process.env.MONGODB_DB_NAME || 'thiran_db',
      serverSelectionTimeoutMS: 10000
    };

    await mongoose.connect(uri, options);
    isConnected = true;
    connectionError = null;

    // Safely log success without revealing password or credentials
    const maskedUri = uri.replace(/\/\/([^:]+):([^@]+)@/, '//$1:****@');
    console.log(`[MongoDB Atlas] Connected to database '${options.dbName}' via: ${maskedUri}`);
    return true;
  } catch (error) {
    isConnected = false;
    connectionError = error.message;

    // Check for IP Whitelist / TLS handshake alert 80
    const isSslAlert80 = error.message.includes('SSL alert number 80') ||
      error.message.includes('tlsv1 alert internal error') ||
      (error.reason && JSON.stringify(error.reason).includes('SSL alert number 80'));

    if (isSslAlert80) {
      console.error('[MongoDB Atlas Notice] Atlas rejected connection (TLS alert 80). Your current IP address is not whitelisted in MongoDB Atlas Network Access. Add your IP address in Atlas Network Access: https://cloud.mongodb.com -> Network Access -> Add IP Address.');
    } else {
      console.error('[MongoDB Error] Failed to connect to MongoDB Atlas:', error.message);
    }

    return false;
  }
}

/**
 * Disconnect MongoDB
 */
async function disconnectMongoDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    isConnected = false;
    console.log('[MongoDB] Disconnected successfully.');
  }
}

/**
 * Get sanitized MongoDB connection status for /api/health
 */
function getMongoStatus() {
  const states = {
    0: 'Disconnected',
    1: 'Connected',
    2: 'Connecting',
    3: 'Disconnecting'
  };

  const stateCode = mongoose.connection.readyState;
  const isReady = stateCode === 1;
  const rawUri = process.env.MONGODB_URI || '';
  const isConfigured = Boolean(rawUri && !rawUri.includes('<password>') && !rawUri.includes('<username>'));

  return {
    configured: isConfigured,
    ready: isReady,
    connected: isReady,
    status: states[stateCode] || 'Unknown',
    database: process.env.MONGODB_DB_NAME || 'thiran_db',
    error: connectionError ? connectionError : (isReady ? null : 'MongoDB Atlas is not connected'),
    isAtlas: rawUri.includes('mongodb+srv://') || rawUri.includes('.mongodb.net')
  };
}

module.exports = {
  connectMongoDB,
  disconnectMongoDB,
  getMongoStatus,
  mongoose
};
