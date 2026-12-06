const dns = require('dns');

/**
 * Configure Node.js DNS resolution to use public DNS servers (Google & Cloudflare).
 * This resolves the Windows Node.js bug where the default system DNS fails
 * MongoDB Atlas SRV record lookups with 'querySrv ECONNREFUSED'.
 */
function setupDns() {
  try {
    if (typeof dns.setDefaultResultOrder === 'function') {
      // Prioritize native IPv4 over carrier DNS64/NAT64 (64:ff9b::) addresses in dns.lookup()
      dns.setDefaultResultOrder('ipv4first');
    }
    dns.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
    console.log('[DNS] Node.js DNS configured with ipv4first order and Google (8.8.8.8) / Cloudflare (1.1.1.1) nameservers.');
    return true;
  } catch (err) {
    console.warn('[DNS Warning] Failed to configure custom DNS servers:', err.message);
    return false;
  }
}

// Execute immediately when required
setupDns();

module.exports = { setupDns };
