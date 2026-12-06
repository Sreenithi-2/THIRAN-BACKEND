// Configure DNS resolution before Mongoose or MongoDB driver initiates connections
const { enablePublicDnsFallback } = require('./dns');

const path = require('path');
const dns = require('dns').promises;
const tls = require('tls');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

let isConnected = false;
let connectionError = null;
let listenersAttached = false;
let lastDiagnostics = null;
let connectPromise = null;

/**
 * Normalize env URI (trim whitespace and accidental surrounding quotes from dashboard env UI)
 */
function sanitizeEnvUri(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') return '';
  let trimmed = rawValue.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getRuntimeMetadata() {
  let mongodbDriverVersion = null;
  try {
    mongodbDriverVersion = require('mongodb/package.json').version;
  } catch (_) {}

  return {
    nodeVersion: process.version,
    opensslVersion: process.versions.openssl,
    mongooseVersion: mongoose.version,
    mongodbDriverVersion,
    platform: process.platform
  };
}

/**
 * Parse a MongoDB connection URI without returning or logging credentials.
 */
function parseSafeUriMetadata(uri) {
  if (!uri || typeof uri !== 'string') {
    return { valid: false, reason: 'URI is empty or not a string' };
  }

  const trimmed = uri.trim();
  const match = trimmed.match(/^(mongodb(?:\+srv)?):\/\/(?:([^:@]+):([^@]*)@)?([^/?]+)(?:\/([^?]*))?(?:\?(.*))?$/);
  if (!match) {
    return { valid: false, reason: 'Malformed MongoDB URI format' };
  }

  const [, scheme, username = '', rawPassword = '', host, pathDb = '', queryStr = ''] = match;
  let hasUnencodedSpecials = false;
  if (rawPassword) {
    try {
      const decoded = decodeURIComponent(rawPassword);
      hasUnencodedSpecials = decoded === rawPassword && /[:/?#\[\]@!$&'()*+,;=]/.test(rawPassword);
    } catch (_) {
      hasUnencodedSpecials = true;
    }
  }

  return {
    valid: true,
    scheme,
    isSrv: scheme === 'mongodb+srv',
    hasCredentials: Boolean(username && rawPassword),
    username: username ? username : '(none)',
    passwordConfigured: Boolean(rawPassword),
    hasUnencodedSpecials,
    host,
    pathDbName: pathDb || null,
    targetDbName: process.env.MONGODB_DB_NAME || pathDb || 'thiran_db',
    queryOptions: queryStr || '(default)'
  };
}

/**
 * Extract per-shard error summaries from a MongooseServerSelectionError Map.
 */
function extractShardErrors(error) {
  const shardErrors = [];
  if (error && error.reason && error.reason.servers && typeof error.reason.servers.entries === 'function') {
    for (const [shardHost, desc] of error.reason.servers.entries()) {
      const shardMsg = desc && desc.error ? desc.error.message : null;
      shardErrors.push({
        host: shardHost,
        type: (desc && desc.type) || 'Unknown',
        error: shardMsg || 'No handshake detail'
      });
    }
  }
  return shardErrors;
}

/**
 * Run safe DNS + TLS diagnostics when connection fails (never logs credentials or full URI).
 */
async function runSafeDiagnostics(uriMeta, shardErrors = []) {
  const diag = {
    checkedAt: new Date().toISOString(),
    runtime: getRuntimeMetadata(),
    host: uriMeta.host || null,
    scheme: uriMeta.scheme || null,
    database: uriMeta.targetDbName || 'thiran_db',
    detectedPublicIpv4: null,
    dnsSrvResolved: false,
    dnsTxtResolved: false,
    srvTargets: [],
    tlsCheck: [],
    shardErrors
  };

  for (const probe of [
    { url: 'https://api.ipify.org?format=json', json: true },
    { url: 'https://ipv4.icanhazip.com', json: false }
  ]) {
    try {
      const ipRes = await fetch(probe.url, { signal: AbortSignal.timeout(4000) });
      if (ipRes.ok) {
        const detected = probe.json
          ? (await ipRes.json()).ip
          : (await ipRes.text()).trim();
        if (detected) {
          diag.detectedPublicIpv4 = detected;
          console.log(`[MongoDB Diagnostics] Current egress Public IPv4: ${diag.detectedPublicIpv4}`);
          break;
        }
      }
    } catch (_) {}
  }

  if (!uriMeta.valid || !uriMeta.host) {
    return diag;
  }

  try {
    if (uriMeta.isSrv) {
      let srv;
      try {
        srv = await dns.resolveSrv(`_mongodb._tcp.${uriMeta.host}`);
      } catch (primaryDnsErr) {
        enablePublicDnsFallback();
        srv = await dns.resolveSrv(`_mongodb._tcp.${uriMeta.host}`);
      }
      diag.dnsSrvResolved = Array.isArray(srv) && srv.length > 0;
      diag.srvTargets = srv.map(r => `${r.name}:${r.port}`);
      console.log(`[MongoDB Diagnostics] DNS SRV resolved ${diag.srvTargets.length} shard(s) for ${uriMeta.host}: ${diag.srvTargets.join(', ')}`);

      try {
        const txt = await dns.resolveTxt(uriMeta.host);
        diag.dnsTxtResolved = Array.isArray(txt) && txt.length > 0;
        console.log(`[MongoDB Diagnostics] DNS TXT options: ${txt.map(t => t.join('')).join('; ')}`);
      } catch (txtErr) {
        console.warn(`[MongoDB Diagnostics] DNS TXT lookup warning: ${txtErr.code || txtErr.message}`);
      }
    } else {
      diag.srvTargets = uriMeta.host.split(',').map(h => (h.includes(':') ? h : `${h}:27017`));
    }
  } catch (dnsErr) {
    console.error(`[MongoDB Diagnostics] DNS SRV resolution failed (${dnsErr.code || 'DNS_ERROR'}): ${dnsErr.message}`);
  }

  // Probe the first resolved shard with strict TLS certificate validation enabled
  const firstTarget = diag.srvTargets[0];
  if (firstTarget) {
    const [probeHost, probePortStr] = firstTarget.split(':');
    const probePort = parseInt(probePortStr, 10) || 27017;
    const tlsResult = await new Promise((resolve) => {
      const socket = tls.connect({
        host: probeHost,
        port: probePort,
        servername: probeHost,
        family: 4,
        autoSelectFamily: false,
        rejectUnauthorized: true,
        timeout: 4000
      }, () => {
        const res = {
          target: firstTarget,
          connected: true,
          authorized: socket.authorized,
          protocol: socket.getProtocol()
        };
        socket.end();
        resolve(res);
      });

      socket.on('error', (tlsErr) => {
        resolve({
          target: firstTarget,
          connected: false,
          code: tlsErr.code || 'TLS_ERROR',
          error: tlsErr.message.trim()
        });
      });

      socket.on('timeout', () => {
        socket.destroy();
        resolve({
          target: firstTarget,
          connected: false,
          code: 'ETIMEDOUT',
          error: 'TLS probe timed out after 4000ms'
        });
      });
    });

    diag.tlsCheck.push(tlsResult);
    if (tlsResult.connected) {
      console.log(`[MongoDB Diagnostics] TLS handshake succeeded to ${firstTarget} (protocol=${tlsResult.protocol}, authorized=${tlsResult.authorized}).`);
    } else {
      console.error(`[MongoDB Diagnostics] TLS handshake failed to ${firstTarget} [${tlsResult.code}]: ${tlsResult.error}`);
    }
  }

  return diag;
}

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

  const uri = sanitizeEnvUri(customUri || process.env.MONGODB_URI || '');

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

  const uriMeta = parseSafeUriMetadata(uri);
  if (!uriMeta.valid) {
    connectionError = uriMeta.reason;
    console.error(`[MongoDB Error] Invalid MONGODB_URI configuration: ${uriMeta.reason}`);
    return false;
  }

  if (uriMeta.hasUnencodedSpecials) {
    console.warn('[MongoDB Warning] Database password appears to contain unencoded URL-reserved characters (e.g., @, :, /, #). Percent-encode special characters with encodeURIComponent().');
  }

  // If already connected, verify live server state
  if (mongoose.connection.readyState === 1) {
    isConnected = true;
    connectionError = null;
    return true;
  }

  // Deduplicate concurrent connection attempts (e.g., startup + early incoming requests)
  if (connectPromise) {
    return connectPromise;
  }

  connectPromise = (async () => {
    try {
      const options = {
        dbName: uriMeta.targetDbName,
        family: 4,
        autoSelectFamily: false,
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000
      };

      console.log(`[MongoDB] Connecting to ${uriMeta.scheme}://${uriMeta.host}/${options.dbName} (user: ${uriMeta.username})...`);
      await mongoose.connect(uri, options);
      isConnected = true;
      connectionError = null;
      lastDiagnostics = {
        checkedAt: new Date().toISOString(),
        runtime: getRuntimeMetadata(),
        host: uriMeta.host,
        scheme: uriMeta.scheme,
        database: options.dbName,
        dnsSrvResolved: true,
        tlsConnected: true
      };

      console.log(`[MongoDB Atlas] Connected to database '${options.dbName}' on host '${uriMeta.host}'.`);
      return true;
    } catch (error) {
      isConnected = false;
      const shardErrors = extractShardErrors(error);
      const combinedMessages = [
        error.message || '',
        ...shardErrors.map(s => s.error || '')
      ].join(' | ');

      const isSslAlert80 =
        combinedMessages.includes('SSL alert number 80') ||
        combinedMessages.includes('tlsv1 alert internal error') ||
        combinedMessages.includes('ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR');

      const isAuthError =
        combinedMessages.includes('Authentication failed') ||
        combinedMessages.includes('bad auth') ||
        error.code === 8000;

      lastDiagnostics = await runSafeDiagnostics(uriMeta, shardErrors);

      if (isSslAlert80) {
        const ipHint = lastDiagnostics && lastDiagnostics.detectedPublicIpv4
          ? ` Detected outbound IPv4: ${lastDiagnostics.detectedPublicIpv4}.`
          : '';
        connectionError = `Atlas rejected TLS handshake (SSL alert number 80 / tlsv1 alert internal error) on shard connections.${ipHint} Verify this outbound IPv4 (or full cloud CIDR range) is Active in MongoDB Atlas Network Access and that cluster '${uriMeta.host}' is not paused.`;
        console.error(`[MongoDB Atlas Notice] ${connectionError}`);
        console.error('[MongoDB Atlas Notice] Note: On Render or other cloud platforms, confirm the exact egress IP in Connect -> Outbound (or check diagnostics.detectedPublicIpv4 in /api/health) against Atlas Network Access.');
      } else if (isAuthError) {
        connectionError = `MongoDB authentication failed for user '${uriMeta.username}'. Verify Atlas Database Access credentials and password URL encoding.`;
        console.error(`[MongoDB Error] ${connectionError}`);
      } else {
        connectionError = error.message;
        console.error('[MongoDB Error] Failed to connect to MongoDB Atlas:', error.message);
      }

      if (shardErrors.length > 0) {
        shardErrors.forEach(s => {
          console.error(`[MongoDB Shard Detail] ${s.host} (${s.type}): ${s.error.trim()}`);
        });
      }

      return false;
    }
  })().finally(() => {
    connectPromise = null;
  });

  return connectPromise;
}

/**
 * Shared guard to ensure Mongoose is connected (readyState === 1) before DB operations
 */
async function ensureMongoConnected() {
  if (mongoose.connection.readyState === 1) return true;
  if (!sanitizeEnvUri(process.env.MONGODB_URI || '')) return false;
  await connectMongoDB();
  return mongoose.connection.readyState === 1;
}

function isMongoNetworkError(error) {
  if (!error) return false;
  const name = error.name || '';
  const msg = error.message || '';
  return (
    name === 'MongooseServerSelectionError' ||
    name === 'MongoNetworkError' ||
    name === 'MongoServerSelectionError' ||
    name === 'MongoNotConnectedError' ||
    msg.includes('Client must be connected') ||
    msg.includes('Topology is closed')
  );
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
  const rawUri = sanitizeEnvUri(process.env.MONGODB_URI || '');
  const isConfigured = Boolean(rawUri && !rawUri.includes('<password>') && !rawUri.includes('<username>'));

  return {
    configured: isConfigured,
    ready: isReady,
    connected: isReady,
    status: states[stateCode] || 'Unknown',
    database: process.env.MONGODB_DB_NAME || 'thiran_db',
    error: isReady ? null : (connectionError || 'MongoDB Atlas is not connected'),
    isAtlas: rawUri.includes('mongodb+srv://') || rawUri.includes('.mongodb.net'),
    diagnostics: lastDiagnostics || { runtime: getRuntimeMetadata() }
  };
}

module.exports = {
  connectMongoDB,
  disconnectMongoDB,
  ensureMongoConnected,
  isMongoNetworkError,
  getMongoStatus,
  parseSafeUriMetadata,
  mongoose
};
