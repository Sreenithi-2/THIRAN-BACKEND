// Configure DNS resolution before any network operations
require('./config/dns');

const path = require('path');
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');

// Load environment variables from backend/.env regardless of CWD
dotenv.config({ path: path.resolve(__dirname, '.env') });
dotenv.config(); // fallback to current cwd if any

const { testConnection, getDbStatus } = require('./config/db');
const { connectMongoDB, getMongoStatus } = require('./config/mongodb');
const authRoutes = require('./routes/authRoutes');
const blogRoutes = require('./routes/blogRoutes');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware configuration
const configuredOrigins = (process.env.CORS_ORIGIN || '*')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);

app.use(cors({
  origin: function (origin, callback) {
    // Allow non-browser requests (no Origin) or wildcard '*'
    if (!origin || configuredOrigins.includes('*') || configuredOrigins.includes(origin)) {
      return callback(null, true);
    }
    // Always allow local development origins
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS origin '${origin}' is not allowed.`));
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 204
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging middleware
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} ${res.statusCode} - ${duration}ms`);
  });
  next();
});

// Root route
app.get('/', (req, res) => {
  res.json({
    project: 'THIRAN (திறன்) - Online Learning Platform',
    status: 'Running',
    version: '1.0.0',
    module: 'Module 03 - MongoDB Atlas Integration',
    documentation: {
      health: 'GET /api/health',
      auth: {
        register: 'POST /api/auth/register',
        login: 'POST /api/auth/login',
        me: 'GET /api/auth/me (Bearer JWT required)',
        logout: 'POST /api/auth/logout'
      },
      blogs: {
        list: 'GET /api/blogs',
        getById: 'GET /api/blogs/:id',
        create: 'POST /api/blogs (Bearer JWT required)',
        update: 'PUT /api/blogs/:id (Bearer JWT required)',
        delete: 'DELETE /api/blogs/:id (Bearer JWT required)'
      }
    }
  });
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  const mongoStatus = getMongoStatus();
  const dbStatus = getDbStatus();

  res.status(200).json({
    status: 'OK',
    message: 'THIRAN backend service is operational.',
    timestamp: new Date().toISOString(),
    uptime: `${Math.floor(process.uptime())} seconds`,
    primaryDatabase: {
      type: 'MongoDB Atlas',
      status: mongoStatus.ready ? 'Connected' : mongoStatus.status,
      database: mongoStatus.database,
      isAtlas: mongoStatus.isAtlas,
      configured: mongoStatus.configured,
      connected: mongoStatus.ready,
      error: mongoStatus.error,
      diagnostics: mongoStatus.diagnostics
    },
    mongodbConnected: mongoStatus.ready,
    secondaryDatabase: {
      type: 'MySQL',
      connected: dbStatus.connected,
      mode: dbStatus.mode
    }
  });
});

// Mount API routes
app.use('/api/auth', authRoutes);
app.use('/api/blogs', blogRoutes);

// 404 Route Handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Endpoint '${req.method} ${req.originalUrl}' not found.`
  });
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('[Unhandled Global Error]', err);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal server error',
    ...(process.env.NODE_ENV !== 'production' && { stack: err.stack })
  });
});

// Start Express Server
let server = null;

async function startServer(port = PORT) {
  // Establish database connections before opening HTTP port so early login requests do not race startup
  await connectMongoDB();
  await testConnection();

  return new Promise((resolve, reject) => {
    const s = app.listen(port);

    s.on('listening', () => {
      server = s;
      console.log('===================================================');
      console.log(` THIRAN (திறன்) Backend Server`);
      console.log(` Running on: http://localhost:${port}`);
      console.log(` Health Check: http://localhost:${port}/api/health`);
      console.log(` Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log('===================================================');
      resolve(s);
    });

    s.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.error('================================================================');
        console.error(`[PORT CONFLICT ERROR] Port ${port} is already in use by another process.`);
        console.error(`Duplicate backend startup prevented. Another process is currently listening on port ${port}.`);
        console.error(`To start the server:`);
        console.error(`  1. Check running processes on port ${port}: netstat -ano | findstr :${port}`);
        console.error(`  2. Stop the conflicting process before starting a new backend instance.`);
        console.error('================================================================');
      } else {
        console.error(`[Server Error] Failed to start on port ${port}:`, err.message);
      }
      reject(err);
    });
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    // Graceful exit on port conflict or startup failure without unhandled promise rejection
    process.exit(1);
  });
}

module.exports = { app, server, startServer };
