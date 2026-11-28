const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
require('dotenv').config({ path: __dirname + '/.env' });

const BASE_URL = 'http://localhost:5000/api';
const JWT_SECRET = process.env.JWT_SECRET || 'thiran_fallback_jwt_secret_key_2026';

async function req(path, options = {}) {
  const url = `${BASE_URL}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  let data;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  return { status: res.status, ok: res.ok, data };
}

async function runAudit() {
  console.log('================================================================');
  console.log('THIRAN - Module 05 Blog Ownership Authorization Security Audit');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  function report(testName, isSuccess, details = '') {
    if (isSuccess) {
      console.log(`[PASS] ${testName}`);
      if (details) console.log(`       -> ${details}`);
      passed++;
    } else {
      console.error(`[FAIL] ${testName}`);
      if (details) console.error(`       -> ${details}`);
      failed++;
    }
  }

  try {
    const timestamp = Date.now();

    // 1. Health check
    const health = await req('/health');
    report('1. Backend & Atlas Connection Verified', 
      health.ok && health.data?.primaryDatabase?.connected,
      `Atlas Status: ${health.data?.primaryDatabase?.status}`
    );

    // 2. Privilege Escalation Prevention in Registration
    // Attempt to register an 'admin' via public registration payload
    const maliciousAdminReg = await req('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: `Hacker ${timestamp}`,
        email: `hacker_${timestamp}@test.com`,
        password: 'Password123!',
        confirm_password: 'Password123!',
        role: 'admin' // Attempting privilege escalation
      })
    });

    const hackerLogin = await req('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: `hacker_${timestamp}@test.com`,
        password: 'Password123!'
      })
    });

    const hackerDecoded = jwt.decode(hackerLogin.data?.token || '');
    report('2. Public Registration Privilege Escalation Protection',
      hackerDecoded?.role !== 'admin' && hackerLogin.data?.user?.role !== 'admin',
      `Assigned role is "${hackerLogin.data?.user?.role}" instead of requested "admin"`
    );

    // Register User A (Legitimate Author)
    const userA = {
      name: `Legitimate Author ${timestamp}`,
      email: `author_${timestamp}@test.com`,
      password: 'Password123!',
      confirm_password: 'Password123!',
      role: 'student'
    };
    await req('/auth/register', { method: 'POST', body: JSON.stringify(userA) });
    const loginA = await req('/auth/login', { method: 'POST', body: JSON.stringify({ email: userA.email, password: userA.password }) });
    const tokenA = loginA.data.token;
    const userAId = loginA.data.user.id || loginA.data.user._id;

    // Register User B (Impersonator / Attacker)
    // Same display name as User A to test name-match spoofing
    const userB = {
      name: `Legitimate Author ${timestamp}`, // Identical display name
      email: `userb_${timestamp}@test.com`,
      password: 'Password123!',
      confirm_password: 'Password123!',
      role: 'student'
    };
    await req('/auth/register', { method: 'POST', body: JSON.stringify(userB) });
    const loginB = await req('/auth/login', { method: 'POST', body: JSON.stringify({ email: userB.email, password: userB.password }) });
    const tokenB = loginB.data.token;
    const userBId = loginB.data.user.id || loginB.data.user._id;

    // Create a Genuine Admin Token signed with server JWT_SECRET
    const genuineAdminToken = jwt.sign({
      id: new mongoose.Types.ObjectId().toString(),
      name: 'System Administrator',
      email: 'admin@thiran.edu',
      role: 'admin'
    }, JWT_SECRET, { expiresIn: '1h' });

    // 3. User A creates a Public Article and a Private Article
    // Test: User A attempts to pass forged author in body
    const forgedAuthorId = new mongoose.Types.ObjectId().toString();
    const createPubRes = await req('/blogs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: `Public Security Audit Article ${timestamp}`,
        content: 'Original content by User A.',
        category: 'Web Development',
        isPrivate: false,
        author: forgedAuthorId, // Injected untrusted author
        user_id: forgedAuthorId,
        author_email: 'forged@attacker.com'
      })
    });

    const pubBlog = createPubRes.data.blog;
    const pubBlogId = pubBlog?.id || pubBlog?._id;

    report('3. Untrusted Frontend Author Injection in Creation Ignored',
      pubBlog?.author_id === userAId && pubBlog?.author_id !== forgedAuthorId,
      `Stored author is strictly verified JWT user ID: ${pubBlog?.author_id}`
    );

    // Create Private Blog by User A
    const createPrivRes = await req('/blogs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: `Private Security Audit Notes ${timestamp}`,
        content: 'Strictly confidential research.',
        category: 'Database',
        isPrivate: true
      })
    });
    const privBlog = createPrivRes.data.blog;
    const privBlogId = privBlog?.id || privBlog?._id;

    // 4. Cross-User Edit Attack by User B (Identical Name)
    const crossEditRes = await req(`/blogs/${pubBlogId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({
        title: 'Tampered by User B with matching display name',
        content: 'Malicious modification'
      })
    });
    report('4. Cross-User Edit Attack (Prevented by strict JWT ID match)',
      crossEditRes.status === 403,
      `Rejected with status ${crossEditRes.status} (${crossEditRes.data?.message})`
    );

    // 5. Cross-User Edit Attack with Spoofed Author in Body
    const spoofEditRes = await req(`/blogs/${pubBlogId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({
        title: 'Tampered by User B injecting User A ID',
        author: userAId,
        author_id: userAId,
        author_email: userA.email
      })
    });
    report('5. Cross-User Edit with Injected Author Fields in Request Body',
      spoofEditRes.status === 403,
      `Rejected with status ${spoofEditRes.status} (${spoofEditRes.data?.message})`
    );

    // 6. Cross-User Delete Attack by User B
    const crossDeleteRes = await req(`/blogs/${pubBlogId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    report('6. Cross-User Delete Attack (Prevented by strict JWT ID match)',
      crossDeleteRes.status === 403,
      `Rejected with status ${crossDeleteRes.status} (${crossDeleteRes.data?.message})`
    );

    // 7. Cross-User Access to Private Blog
    const crossPrivateReadRes = await req(`/blogs/${privBlogId}`, {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    report('7. Cross-User Private Blog Read (Prevented by strict JWT ID match)',
      crossPrivateReadRes.status === 403,
      `User B blocked with status ${crossPrivateReadRes.status} (${crossPrivateReadRes.data?.message})`
    );

    // 8. Anonymous Access to Private Blog
    const anonPrivateReadRes = await req(`/blogs/${privBlogId}`);
    report('8. Anonymous Private Blog Read (Prevented by strict JWT ID match)',
      anonPrivateReadRes.status === 403,
      `Unauthenticated visitor blocked with status ${anonPrivateReadRes.status}`
    );

    // 9. Legitimate Author Access to Private Blog
    const authorPrivateReadRes = await req(`/blogs/${privBlogId}`, {
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    report('9. Verified Author Reading Own Private Blog',
      authorPrivateReadRes.ok && authorPrivateReadRes.data?.blog?.title === privBlog.title,
      `User A successfully opened private article "${authorPrivateReadRes.data?.blog?.title}"`
    );

    // 10. Trusted Admin Reading Private Blog
    const adminPrivateReadRes = await req(`/blogs/${privBlogId}`, {
      headers: { Authorization: `Bearer ${genuineAdminToken}` }
    });
    report('10. Trusted Admin Reading Any Private Blog',
      adminPrivateReadRes.ok && adminPrivateReadRes.data?.blog?.title === privBlog.title,
      `Admin successfully accessed private blog under governance`
    );

    // 11. Legitimate Author Editing Own Blog
    const authorEditRes = await req(`/blogs/${pubBlogId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: `Updated Legitimate Title ${timestamp}`,
        content: 'Legitimate update by User A.',
        category: 'Web Development'
      })
    });
    report('11. Legitimate Author Updating Own Blog',
      authorEditRes.ok && authorEditRes.data?.blog?.title === `Updated Legitimate Title ${timestamp}`,
      `Title successfully updated to "${authorEditRes.data?.blog?.title}"`
    );

    // 12. Trusted Admin Editing Any Blog
    const adminEditRes = await req(`/blogs/${pubBlogId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${genuineAdminToken}` },
      body: JSON.stringify({
        title: `Admin Moderated Title ${timestamp}`
      })
    });
    report('12. Trusted Admin Updating Blog (Moderation Privilege)',
      adminEditRes.ok && adminEditRes.data?.blog?.title === `Admin Moderated Title ${timestamp}`,
      `Admin successfully updated title to "${adminEditRes.data?.blog?.title}"`
    );

    // 13. Legitimate Author Deleting Own Blog
    const authorDeleteRes = await req(`/blogs/${pubBlogId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    report('13. Legitimate Author Deleting Own Blog',
      authorDeleteRes.ok && authorDeleteRes.data?.id === pubBlogId,
      `Author A successfully deleted own blog post`
    );

    // 14. Trusted Admin Deleting Any Blog
    const adminDeleteRes = await req(`/blogs/${privBlogId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${genuineAdminToken}` }
    });
    report('14. Trusted Admin Deleting Blog (Moderation Privilege)',
      adminDeleteRes.ok && adminDeleteRes.data?.id === privBlogId,
      `Admin successfully removed private blog post`
    );

    // 15. Verify Database State Post-Deletion
    const finalFeed = await req('/blogs');
    const isPubPresent = finalFeed.data?.blogs?.some(b => (b.id || b._id) === pubBlogId);
    const isPrivPresent = finalFeed.data?.blogs?.some(b => (b.id || b._id) === privBlogId);
    report('15. Final State Verification in MongoDB Atlas',
      !isPubPresent && !isPrivPresent,
      'Deleted test articles completely expunged from database'
    );

  } catch (err) {
    console.error('Audit execution error:', err);
    failed++;
  }

  console.log('\n================================================================');
  console.log(`SECURITY AUDIT SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  process.exit(failed > 0 ? 1 : 0);
}

runAudit();
