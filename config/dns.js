const dns = require('dns');

/**
 * Configure Node.js DNS resolution to use public DNS servers (Google & Cloudflare).
 * This resolves the Windows Node.js bug where the default system DNS fails
 * MongoDB Atlas SRV record lookups with 'querySrv ECONNREFUSED'.
 */
function setupDns() {
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
    console.log('[DNS] Node.js DNS configured with Google (8.8.8.8) and Cloudflare (1.1.1.1) nameservers.');
    return true;
  } catch (err) {
    console.warn('[DNS Warning] Failed to configure custom DNS servers:', err.message);
    return false;
  }
}

// Execute immediately when required
setupDns();

module.exports = { setupDns };
