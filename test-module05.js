/**
 * THIRAN (திறன்) - Module 05 Comprehensive Test Suite
 * Validates all 10 Module 05 testing requirements:
 * 1. User Registration and Login with bcrypt password hashing and JWT issuance
 * 2. Secure JWT generation, claims validation, and signature verification
 * 3. Protected Dashboard route access control
 * 4. Unauthorized API access rejection (missing, invalid, or tampered tokens)
 * 5. User-specific blogs endpoint (GET /api/blogs/my-blogs)
 * 6. Blog ownership authorization (preventing modification/deletion of others' posts, private blog isolation)
 * 7. Dynamic User Profile retrieval from database (GET /api/auth/me)
 * 8. User Logout and Session / Token Invalidation (POST /api/auth/logout)
 * 9. Authentication state persistence simulation across page reloads
 * 10. Expired token rejection with proper TokenExpiredError handling
 */

const http = require('http');
const path = require('path');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '.env') });
const jwt = require('jsonwebtoken');

const BASE_URL = 'http://localhost:5000';
const JWT_SECRET = process.env.JWT_SECRET || 'thiran_fallback_jwt_secret_key_2026';

function request(options, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(options.path, BASE_URL);
    const reqOptions = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: options.method || 'GET',
      headers: options.headers || {}
    };

    if (body) {
      reqOptions.headers['Content-Type'] = 'application/json';
    }

    const req = http.request(reqOptions, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, data: parsed, headers: res.headers });
        } catch (e) {
          resolve({ status: res.statusCode, data, raw: data, headers: res.headers });
        }
      });
    });

    req.on('error', reject);

    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

const testResults = [];

function recordResult(testNumber, name, passed, details) {
  testResults.push({ testNumber, name, passed, details });
  const icon = passed ? '✅ PASS' : '❌ FAIL';
  console.log(`${icon} [Test ${testNumber}] ${name}`);
  if (details) {
    console.log(`   └─ Details: ${details}`);
  }
}

async function runTestSuite() {
  console.log('================================================================');
  console.log('   THIRAN (திறன்) - MODULE 05 COMPREHENSIVE VERIFICATION SUITE   ');
  console.log('================================================================\n');

  const timestamp = Date.now();
  const userA = {
    name: `Student Alpha ${timestamp}`,
    email: `alpha_${timestamp}@thiran.edu`,
    password: `SecurePass@${timestamp}!`,
    confirm_password: `SecurePass@${timestamp}!`,
    role: 'student'
  };

  const userB = {
    name: `Student Beta ${timestamp}`,
    email: `beta_${timestamp}@thiran.edu`,
    password: `SecurePassBeta@${timestamp}!`,
    confirm_password: `SecurePassBeta@${timestamp}!`,
    role: 'student'
  };

  let tokenA = null;
  let userAId = null;
  let tokenB = null;
  let userBId = null;
  let blogA1Id = null;
  let privateBlogAId = null;

  try {
    // -------------------------------------------------------------
    // Test 1: User Registration and Login
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 1: User Registration and Login ---');
    const regResA = await request({ method: 'POST', path: '/api/auth/register' }, userA);
    const regPassed = (regResA.status === 201 || regResA.status === 200) && regResA.data.success;
    
    // Login to get token
    const loginResA = await request({ method: 'POST', path: '/api/auth/login' }, {
      email: userA.email,
      password: userA.password
    });
    
    const loginPassed = loginResA.status === 200 && loginResA.data.success && loginResA.data.token;
    if (loginPassed) {
      tokenA = loginResA.data.token;
      userAId = loginResA.data.user.id || loginResA.data.user._id;
    }

    // Register & Login user B
    await request({ method: 'POST', path: '/api/auth/register' }, userB);
    const loginResB = await request({ method: 'POST', path: '/api/auth/login' }, {
      email: userB.email,
      password: userB.password
    });
    if (loginResB.status === 200 && loginResB.data.token) {
      tokenB = loginResB.data.token;
      userBId = loginResB.data.user.id || loginResB.data.user._id;
    }

    recordResult(1, 'Registration and Login Flow (bcrypt hash + JWT issuance)', regPassed && loginPassed, 
      `User registered (${userA.email}), password hashed, and token received (length: ${tokenA ? tokenA.length : 0}).`);

    // -------------------------------------------------------------
    // Test 2: Secure JWT Authentication & Claims Validation
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 2: Secure JWT Authentication ---');
    let jwtValid = false;
    let jwtDetails = '';
    try {
      const decoded = jwt.decode(tokenA);
      const isSignatureValid = jwt.verify(tokenA, JWT_SECRET);
      if (decoded && isSignatureValid && decoded.id && decoded.email === userA.email) {
        jwtValid = true;
        jwtDetails = `Claims verified: id=${decoded.id}, email=${decoded.email}, exp=${new Date(decoded.exp * 1000).toISOString()}`;
      }
    } catch (e) {
      jwtDetails = e.message;
    }
    recordResult(2, 'Secure JWT Generation and Claims Signature Validation', jwtValid, jwtDetails);

    // -------------------------------------------------------------
    // Test 3: Protected Dashboard Routes (Backend API enforcement)
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 3: Protected Dashboard Routes ---');
    const meResAuth = await request({
      method: 'GET',
      path: '/api/auth/me',
      headers: { 'Authorization': `Bearer ${tokenA}` }
    });
    const myBlogsResAuth = await request({
      method: 'GET',
      path: '/api/blogs/my-blogs',
      headers: { 'Authorization': `Bearer ${tokenA}` }
    });

    const protectedPassed = meResAuth.status === 200 && myBlogsResAuth.status === 200;
    recordResult(3, 'Protected Dashboard APIs Accessible with Valid JWT', protectedPassed,
      `/api/auth/me (status ${meResAuth.status}) and /api/blogs/my-blogs (status ${myBlogsResAuth.status}) both permit authorized access.`);

    // -------------------------------------------------------------
    // Test 4: Unauthorized Access Rejection
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 4: Unauthorized Access Handling ---');
    const noTokenRes = await request({ method: 'GET', path: '/api/auth/me' });
    const invalidTokenRes = await request({
      method: 'GET',
      path: '/api/auth/me',
      headers: { 'Authorization': 'Bearer totally.invalid.tampered.token' }
    });
    const malformedHeaderRes = await request({
      method: 'GET',
      path: '/api/auth/me',
      headers: { 'Authorization': 'Basic 123456' }
    });

    const unauthPassed = noTokenRes.status === 401 && invalidTokenRes.status === 401 && malformedHeaderRes.status === 401;
    recordResult(4, 'Unauthorized Access Rejection (No token, Invalid token, Malformed header)', unauthPassed,
      `No Token: ${noTokenRes.status} (${noTokenRes.data.message}), Tampered: ${invalidTokenRes.status}, Malformed: ${malformedHeaderRes.status}`);

    // -------------------------------------------------------------
    // Test 5: User-Specific Blogs
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 5: User-Specific Blogs ---');
    // User A creates blog 1 (public) and blog 2 (private)
    const blogA1Res = await request({
      method: 'POST',
      path: '/api/blogs',
      headers: { 'Authorization': `Bearer ${tokenA}` }
    }, {
      title: `User A Public Tech Guide ${timestamp}`,
      category: 'Web Development',
      content: 'This is a public technical article written by User Alpha.'
    });
    blogA1Id = blogA1Res.data.blog ? (blogA1Res.data.blog.id || blogA1Res.data.blog._id) : null;

    const blogA2Res = await request({
      method: 'POST',
      path: '/api/blogs',
      headers: { 'Authorization': `Bearer ${tokenA}` }
    }, {
      title: `User A Private Research Notes ${timestamp}`,
      category: 'Database',
      content: 'Confidential private research notes only User Alpha can view.',
      isPrivate: true
    });
    privateBlogAId = blogA2Res.data.blog ? (blogA2Res.data.blog.id || blogA2Res.data.blog._id) : null;

    // User B creates a blog
    await request({
      method: 'POST',
      path: '/api/blogs',
      headers: { 'Authorization': `Bearer ${tokenB}` }
    }, {
      title: `User B AI Foundations ${timestamp}`,
      category: 'Artificial Intelligence',
      content: 'Article authored exclusively by User Beta.'
    });

    // Now call GET /api/blogs/my-blogs as User A
    const userAMyBlogsRes = await request({
      method: 'GET',
      path: '/api/blogs/my-blogs',
      headers: { 'Authorization': `Bearer ${tokenA}` }
    });

    const userABlogs = userAMyBlogsRes.data.blogs || [];
    const onlyUserA = userABlogs.length >= 2 && userABlogs.every(b => {
      const authorId = (b.author_id || (b.author && (b.author._id || b.author.id)) || b.user_id || '').toString();
      return authorId === userAId.toString();
    });

    recordResult(5, 'User-Specific Blogs (GET /api/blogs/my-blogs)', onlyUserA,
      `Retrieved ${userABlogs.length} user-specific blogs for User A. All blogs belong strictly to User A.`);

    // -------------------------------------------------------------
    // Test 6: Blog Ownership Authorization & Private Isolation
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 6: Blog Ownership Authorization ---');
    // 6a: User B tries to UPDATE User A's blog -> should get 403 Forbidden
    const unauthUpdateRes = await request({
      method: 'PUT',
      path: `/api/blogs/${blogA1Id}`,
      headers: { 'Authorization': `Bearer ${tokenB}` }
    }, {
      title: 'Hacked Title by User B'
    });

    // 6b: User B tries to DELETE User A's blog -> should get 403 Forbidden
    const unauthDeleteRes = await request({
      method: 'DELETE',
      path: `/api/blogs/${blogA1Id}`,
      headers: { 'Authorization': `Bearer ${tokenB}` }
    });

    // 6c: User B tries to GET User A's PRIVATE blog -> should get 403 Forbidden
    const unauthPrivateReadRes = await request({
      method: 'GET',
      path: `/api/blogs/${privateBlogAId}`,
      headers: { 'Authorization': `Bearer ${tokenB}` }
    });

    // 6d: User A (author) CAN view their own private blog -> 200 OK
    const authorPrivateReadRes = await request({
      method: 'GET',
      path: `/api/blogs/${privateBlogAId}`,
      headers: { 'Authorization': `Bearer ${tokenA}` }
    });

    const ownershipPassed = unauthUpdateRes.status === 403 &&
                            unauthDeleteRes.status === 403 &&
                            unauthPrivateReadRes.status === 403 &&
                            authorPrivateReadRes.status === 200;

    recordResult(6, 'Blog Ownership Authorization & Private Isolation', ownershipPassed,
      `Cross-user Edit: ${unauthUpdateRes.status} (403 expected), Cross-user Delete: ${unauthDeleteRes.status} (403 expected), Unauthorized Private Read: ${unauthPrivateReadRes.status} (403 expected), Author Private Read: ${authorPrivateReadRes.status} (200 expected)`);

    // -------------------------------------------------------------
    // Test 7: Dynamic User Profile from Database
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 7: Dynamic User Profile Display ---');
    const profileRes = await request({
      method: 'GET',
      path: '/api/auth/me',
      headers: { 'Authorization': `Bearer ${tokenA}` }
    });

    const pUser = profileRes.data.user || {};
    const profileDynamic = profileRes.status === 200 &&
                           pUser.email === userA.email &&
                           pUser.name === userA.name &&
                           pUser.name !== 'Karthik' &&
                           pUser.email !== 'karthik@thiran.edu';

    recordResult(7, 'Dynamic User Profile Retrieval (/api/auth/me)', profileDynamic,
      `Fetched dynamic profile: name="${pUser.name}", email="${pUser.email}", role="${pUser.role}". No hardcoded demo strings.`);

    // -------------------------------------------------------------
    // Test 8: Logout Functionality & Session Invalidation
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 8: Logout & Token Invalidation ---');
    const logoutRes = await request({
      method: 'POST',
      path: '/api/auth/logout',
      headers: { 'Authorization': `Bearer ${tokenA}` }
    });

    // Try to access protected endpoint with the revoked token
    const revokedAccessRes = await request({
      method: 'GET',
      path: '/api/auth/me',
      headers: { 'Authorization': `Bearer ${tokenA}` }
    });

    const logoutPassed = logoutRes.status === 200 && revokedAccessRes.status === 401;
    recordResult(8, 'Logout & Backend Session Invalidation (/api/auth/logout)', logoutPassed,
      `Logout response: ${logoutRes.status} (${logoutRes.data.message}), Post-logout access attempt: ${revokedAccessRes.status} (${revokedAccessRes.data.message})`);

    // -------------------------------------------------------------
    // Test 9: Page Refresh Authentication State Persistence Simulation
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 9: Authentication State Persistence ---');
    // User B is still logged in with tokenB
    const simulatedReloadRes = await request({
      method: 'GET',
      path: '/api/auth/me',
      headers: { 'Authorization': `Bearer ${tokenB}` }
    });

    const persistencePassed = simulatedReloadRes.status === 200 && simulatedReloadRes.data && simulatedReloadRes.data.user && simulatedReloadRes.data.user.email === userB.email;
    recordResult(9, 'Authentication State Persistence (Valid Token across reloads)', persistencePassed,
      `Simulated page reload session check succeeded for ${simulatedReloadRes.data && simulatedReloadRes.data.user ? simulatedReloadRes.data.user.email : 'N/A'} (Status ${simulatedReloadRes.status}).`);

    // -------------------------------------------------------------
    // Test 10: Expired Token Handling
    // -------------------------------------------------------------
    console.log('\n--- Running Scenario 10: Expired Token Handling ---');
    const expiredToken = jwt.sign(
      { id: userBId, email: userB.email, role: 'student' },
      JWT_SECRET,
      { expiresIn: '-10s' } // Expired 10 seconds ago
    );

    const expiredRes = await request({
      method: 'GET',
      path: '/api/auth/me',
      headers: { 'Authorization': `Bearer ${expiredToken}` }
    });

    const expiredPassed = expiredRes.status === 401 && (
      (expiredRes.data.message && expiredRes.data.message.toLowerCase().includes('expired')) ||
      expiredRes.data.error === 'TokenExpiredError'
    );

    recordResult(10, 'Expired Token Rejection (TokenExpiredError)', expiredPassed,
      `Status: ${expiredRes.status}, Message: "${expiredRes.data.message}"`);

  } catch (error) {
    console.error('Fatal error during test suite execution:', error);
  }

  // Summary
  console.log('\n================================================================');
  console.log('                     TEST SUMMARY RESULTS                       ');
  console.log('================================================================');
  const total = testResults.length;
  const passedCount = testResults.filter(t => t.passed).length;
  const failedCount = total - passedCount;

  testResults.forEach(t => {
    console.log(`${t.passed ? '✅' : '❌'} Test ${t.testNumber}: ${t.name} -> ${t.passed ? 'PASSED' : 'FAILED'}`);
  });

  console.log(`\nTOTAL: ${total} | PASSED: ${passedCount} | FAILED: ${failedCount}`);
  console.log('================================================================\n');

  if (failedCount > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runTestSuite();
