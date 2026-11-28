/**
 * THIRAN (திறன்) - Author Ownership, Edit/Delete Visibility & CRUD Test Suite
 * 
 * Verifies:
 * 1. Author gets isOwner = true (Edit & Delete buttons shown)
 * 2. Non-Author gets isOwner = false (Edit & Delete buttons hidden)
 * 3. Admin gets isOwner = true (Edit & Delete buttons shown for any blog)
 * 4. Non-Author PUT /api/blogs/:id is rejected with HTTP 403 Forbidden
 * 5. Non-Author DELETE /api/blogs/:id is rejected with HTTP 403 Forbidden
 * 6. Author PUT /api/blogs/:id updates blog successfully with JWT
 * 7. Author DELETE /api/blogs/:id deletes blog successfully with JWT
 * 8. Blog list refreshes and shows accurate data after updates and deletion
 */

const BASE_URL = 'http://127.0.0.1:5000';

async function request(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const { headers, ...restOptions } = options;
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(headers || {})
    },
    ...restOptions
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

// Emulate frontend ownership check logic exactly as implemented in js/dashboard.js
function checkFrontendOwnership(blog, activeUser, decodedToken) {
  const currentUserId = (
    decodedToken?.id ||
    decodedToken?._id ||
    decodedToken?.userId ||
    activeUser?.id ||
    activeUser?._id ||
    ''
  ).toString().trim();

  const currentUserEmail = (
    decodedToken?.email ||
    activeUser?.email ||
    ''
  ).toString().trim().toLowerCase();

  const currentUserRole = (
    decodedToken?.role ||
    activeUser?.role ||
    'student'
  ).toString().trim().toLowerCase();

  let authorId = '';
  if (blog.author_id !== undefined && blog.author_id !== null) {
    authorId = typeof blog.author_id === 'object'
      ? (blog.author_id._id || blog.author_id.id || '').toString()
      : blog.author_id.toString();
  } else if (blog.author !== undefined && blog.author !== null) {
    authorId = typeof blog.author === 'object'
      ? (blog.author._id || blog.author.id || '').toString()
      : blog.author.toString();
  } else if (blog.user_id !== undefined && blog.user_id !== null) {
    authorId = typeof blog.user_id === 'object'
      ? (blog.user_id._id || blog.user_id.id || '').toString()
      : blog.user_id.toString();
  }
  authorId = authorId.trim();

  let authorEmail = '';
  if (blog.author_email) {
    authorEmail = blog.author_email.toString().trim().toLowerCase();
  } else if (blog.author && typeof blog.author === 'object' && blog.author.email) {
    authorEmail = blog.author.email.toString().trim().toLowerCase();
  } else if (blog.user && typeof blog.user === 'object' && blog.user.email) {
    authorEmail = blog.user.email.toString().trim().toLowerCase();
  }

  const isIdMatch = Boolean(currentUserId && authorId && (currentUserId.toLowerCase() === authorId.toLowerCase()));
  const isEmailMatch = Boolean(currentUserEmail && authorEmail && (currentUserEmail === authorEmail));
  const isAdmin = currentUserRole === 'admin';

  return isIdMatch || isEmailMatch || isAdmin;
}

function parseJwt(token) {
  try {
    const parts = token.split('.');
    if (parts.length === 3) {
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(Buffer.from(base64, 'base64').toString('utf8'));
    }
  } catch (_) {}
  return {};
}

async function runTests() {
  console.log('===============================================================');
  console.log(' THIRAN - BLOG AUTHORSHIP, EDIT/DELETE VISIBILITY & CRUD TEST');
  console.log('===============================================================\n');

  const stamp = Date.now();
  let passed = 0;
  let failed = 0;

  function assert(condition, testName, details = '') {
    if (condition) {
      console.log(`  [PASS] ${testName}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${testName} - ${details}`);
      failed++;
    }
  }

  try {
    // 1. Setup User A (Author)
    const userA = {
      name: 'Priya Author',
      full_name: 'Priya Author',
      email: `priya_${stamp}@thiran.edu`,
      password: 'password123',
      confirm_password: 'password123',
      role: 'student'
    };
    await request('/api/auth/register', { method: 'POST', body: JSON.stringify(userA) });
    const loginARes = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: userA.email, password: userA.password })
    });
    const tokenA = loginARes.data?.token;
    const activeUserA = loginARes.data?.user;
    const decodedTokenA = parseJwt(tokenA);

    // 2. Setup User B (Non-Author Student)
    const userB = {
      name: 'Kavitha Reader',
      full_name: 'Kavitha Reader',
      email: `kavitha_${stamp}@thiran.edu`,
      password: 'password123',
      confirm_password: 'password123',
      role: 'student'
    };
    await request('/api/auth/register', { method: 'POST', body: JSON.stringify(userB) });
    const loginBRes = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: userB.email, password: userB.password })
    });
    const tokenB = loginBRes.data?.token;
    const activeUserB = loginBRes.data?.user;
    const decodedTokenB = parseJwt(tokenB);

    // 3. Setup User C (Administrator)
    const userC = {
      name: 'System Admin',
      full_name: 'System Admin',
      email: `admin_${stamp}@thiran.edu`,
      password: 'adminPassword123',
      confirm_password: 'adminPassword123',
      role: 'admin'
    };
    await request('/api/auth/register', { method: 'POST', body: JSON.stringify(userC) });
    const loginCRes = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: userC.email, password: userC.password })
    });
    const tokenC = loginCRes.data?.token;
    const activeUserC = loginCRes.data?.user;
    const decodedTokenC = parseJwt(tokenC);

    console.log('1. User Accounts Initialized:');
    console.log(`   - Author A: ID=${activeUserA.id}, Email=${activeUserA.email}`);
    console.log(`   - Reader B: ID=${activeUserB.id}, Email=${activeUserB.email}`);
    console.log(`   - Admin  C: ID=${activeUserC.id}, Role=${activeUserC.role}\n`);

    // 4. Create Blog as User A
    console.log('2. Creating Blog Post as Author A...');
    const createRes = await request('/api/blogs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: 'Modern Reactive State Architecture in THIRAN',
        category: 'Web Development',
        content: 'Comprehensive deep dive into state management, JWT security, and dynamic UI rendering.'
      })
    });
    const blog = createRes.data?.blog;
    assert(
      createRes.status === 201 && Boolean(blog?.id),
      'Blog created successfully with JWT token',
      `Status: ${createRes.status}`
    );

    // 5. Test Frontend Button Visibility Evaluation
    console.log('\n3. Testing Frontend Button Visibility (isOwner):');
    const isOwnerForAuthor = checkFrontendOwnership(blog, activeUserA, decodedTokenA);
    assert(
      isOwnerForAuthor === true,
      'Author sees Edit and Delete buttons (isOwner = true)',
      `Evaluated: ${isOwnerForAuthor}`
    );

    const isOwnerForNonAuthor = checkFrontendOwnership(blog, activeUserB, decodedTokenB);
    assert(
      isOwnerForNonAuthor === false,
      'Non-Author does NOT see Edit and Delete buttons (isOwner = false)',
      `Evaluated: ${isOwnerForNonAuthor}`
    );

    const isOwnerForAdmin = checkFrontendOwnership(blog, activeUserC, decodedTokenC);
    assert(
      isOwnerForAdmin === true,
      'Administrator sees Edit and Delete buttons for any post (isOwner = true)',
      `Evaluated: ${isOwnerForAdmin}`
    );

    // 6. Test Security: Reject Unauthorized Non-Author Update
    console.log('\n4. Testing Unauthorized Update & Delete Rejection:');
    const unauthUpdateRes = await request(`/api/blogs/${blog.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ title: 'Hacked by User B' })
    });
    assert(
      unauthUpdateRes.status === 403 && unauthUpdateRes.data?.success === false,
      'Reject unauthorized update by Non-Author with HTTP 403 Forbidden',
      `Status: ${unauthUpdateRes.status}, Message: "${unauthUpdateRes.data?.message}"`
    );

    // 7. Test Security: Reject Unauthorized Non-Author Deletion
    const unauthDeleteRes = await request(`/api/blogs/${blog.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    assert(
      unauthDeleteRes.status === 403 && unauthDeleteRes.data?.success === false,
      'Reject unauthorized deletion by Non-Author with HTTP 403 Forbidden',
      `Status: ${unauthDeleteRes.status}, Message: "${unauthDeleteRes.data?.message}"`
    );

    // 8. Test Authorized Update by Author
    console.log('\n5. Testing Authorized Update by Author A:');
    const updateRes = await request(`/api/blogs/${blog.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: 'Updated: Modern Reactive State Architecture in THIRAN',
        category: 'Web Development',
        content: 'Updated content verifying successful PUT request with JWT authorization.'
      })
    });
    assert(
      updateRes.status === 200 &&
      updateRes.data?.success === true &&
      updateRes.data?.blog?.title.startsWith('Updated:'),
      'Author successfully updates blog via PUT /api/blogs/:id',
      `Status: ${updateRes.status}, New Title: "${updateRes.data?.blog?.title}"`
    );

    // 9. Verify Blog List & Detail Refresh
    console.log('\n6. Verifying Blog Data in Database:');
    const verifyGetRes = await request(`/api/blogs/${blog.id}`);
    assert(
      verifyGetRes.status === 200 &&
      verifyGetRes.data?.blog?.title === 'Updated: Modern Reactive State Architecture in THIRAN',
      'GET /api/blogs/:id confirms persisted updates',
      `Fetched Title: "${verifyGetRes.data?.blog?.title}"`
    );

    // 10. Test Authorized Deletion by Author
    console.log('\n7. Testing Authorized Deletion by Author A:');
    const deleteRes = await request(`/api/blogs/${blog.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    assert(
      deleteRes.status === 200 && deleteRes.data?.success === true,
      'Author successfully deletes blog via DELETE /api/blogs/:id',
      `Status: ${deleteRes.status}, Message: "${deleteRes.data?.message}"`
    );

    // 11. Verify 404 after Deletion
    const verify404Res = await request(`/api/blogs/${blog.id}`);
    assert(
      verify404Res.status === 404,
      'GET /api/blogs/:id confirms blog post is permanently removed (HTTP 404)',
      `Status: ${verify404Res.status}`
    );

    // 12. Verify Admin Can Update & Delete Any Blog Post
    console.log('\n8. Testing Administrator Privileges:');
    const adminBlogRes = await request('/api/blogs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` }, // Created by User B
      body: JSON.stringify({
        title: 'Student B Blog to be Managed by Admin',
        category: 'General',
        content: 'Admin moderation check.'
      })
    });
    const blogBId = adminBlogRes.data?.blog?.id;

    // Admin updates User B's blog
    const adminUpdateRes = await request(`/api/blogs/${blogBId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenC}` },
      body: JSON.stringify({ title: 'Moderated by Admin' })
    });
    assert(
      adminUpdateRes.status === 200,
      'Administrator can update any user blog post',
      `Status: ${adminUpdateRes.status}`
    );

    // Admin deletes User B's blog
    const adminDeleteRes = await request(`/api/blogs/${blogBId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenC}` }
    });
    assert(
      adminDeleteRes.status === 200,
      'Administrator can delete any user blog post',
      `Status: ${adminDeleteRes.status}`
    );

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  } finally {
    console.log('\n===============================================================');
    console.log(` SUMMARY: TOTAL: ${passed + failed} | PASSED: ${passed} | FAILED: ${failed}`);
    console.log('===============================================================\n');
    process.exit(failed > 0 ? 1 : 0);
  }
}

runTests();
