const dns = require('dns');

/**
 * Configure Node.js DNS resolution cleanly across Windows and Linux (Render).
 * - Prioritizes IPv4 over IPv6/NAT64 everywhere via ipv4first.
 * - Uses Google/Cloudflare nameservers on Windows where default local DNS fails
 *   MongoDB Atlas SRV lookups with 'querySrv ECONNREFUSED', while preserving
 *   the container's native DNS resolver on Linux/cloud hosts unless needed.
 */
function setupDns() {
  try {
    if (typeof dns.setDefaultResultOrder === 'function') {
      dns.setDefaultResultOrder('ipv4first');
    }

    if (process.platform === 'win32') {
      dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
      console.log('[DNS] Windows DNS configured with ipv4first order and Google (8.8.8.8) / Cloudflare (1.1.1.1) nameservers.');
    } else {
      console.log('[DNS] DNS configured with ipv4first order using system resolver.');
    }
    return true;
  } catch (err) {
    console.warn('[DNS Warning] Failed to configure DNS settings:', err.message);
    return false;
  }
}

function enablePublicDnsFallback() {
  try {
    dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
    return true;
  } catch (_) {
    return false;
  }
}

// Execute immediately when required
setupDns();

module.exports = { setupDns, enablePublicDnsFallback };
