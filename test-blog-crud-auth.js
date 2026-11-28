const mongoose = require('mongoose');
require('dotenv').config({ path: __dirname + '/.env' });

const BASE_URL = 'http://localhost:5000/api';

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

async function runTests() {
  console.log('====================================================');
  console.log('THIRAN - Module 05 Blog View, Edit & Delete Test Suite');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function report(name, success, detail = '') {
    if (success) {
      console.log(`[PASS] ${name}`);
      if (detail) console.log(`       ${detail}`);
      passed++;
    } else {
      console.error(`[FAIL] ${name}`);
      if (detail) console.error(`       ${detail}`);
      failed++;
    }
  }

  try {
    // 0. Check Health
    const health = await req('/health');
    console.log('Backend Health Status:', health.data);
    const mongoConnected = Boolean(health.data?.primaryDatabase?.connected);
    report('Backend & MongoDB Atlas Health', mongoConnected, `MongoDB Atlas Status: ${health.data?.primaryDatabase?.status}`);

    // Create 2 users for authorization testing
    const timestamp = Date.now();
    const userA = {
      name: `Author A ${timestamp}`,
      email: `authorA_${timestamp}@test.com`,
      password: 'Password123!',
      confirm_password: 'Password123!',
      role: 'student'
    };
    const userB = {
      name: `User B ${timestamp}`,
      email: `userB_${timestamp}@test.com`,
      password: 'Password123!',
      confirm_password: 'Password123!',
      role: 'student'
    };

    const regA = await req('/auth/register', { method: 'POST', body: JSON.stringify(userA) });
    const loginA = await req('/auth/login', { method: 'POST', body: JSON.stringify({ email: userA.email, password: userA.password }) });
    const tokenA = loginA.data.token;
    const authorAId = loginA.data.user.id || loginA.data.user._id;

    const regB = await req('/auth/register', { method: 'POST', body: JSON.stringify(userB) });
    const loginB = await req('/auth/login', { method: 'POST', body: JSON.stringify({ email: userB.email, password: userB.password }) });
    const tokenB = loginB.data.token;
    const userBId = loginB.data.user.id || loginB.data.user._id;

    // Test Scenario 1: Open Existing Blog (Read details)
    const existingBlogs = await req('/blogs');
    const initialBlogCount = existingBlogs.data?.blogs?.length || 0;
    if (initialBlogCount > 0) {
      const existingBlogId = existingBlogs.data.blogs[0].id || existingBlogs.data.blogs[0]._id;
      const getSingle = await req(`/blogs/${existingBlogId}`);
      report('Scenario 1: Open Existing Blog', getSingle.ok && Boolean(getSingle.data.blog.title), `Loaded: "${getSingle.data.blog.title}"`);
    } else {
      report('Scenario 1: Open Existing Blog', true, 'No pre-existing blogs, proceeding to created blogs.');
    }

    // Create a public blog and a private blog by Author A
    const publicBlogPayload = {
      title: `Public Post by Author A ${timestamp}`,
      content: 'This is a public technical article shared with the THIRAN learning community.',
      category: 'Web Development',
      isPrivate: false
    };
    const createPub = await req('/blogs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify(publicBlogPayload)
    });
    const pubBlog = createPub.data.blog;
    const pubBlogId = pubBlog.id || pubBlog._id;

    const privateBlogPayload = {
      title: `Private Study Notes by Author A ${timestamp}`,
      content: 'Confidential draft notes for exam prep.',
      category: 'Database',
      isPrivate: true
    };
    const createPriv = await req('/blogs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify(privateBlogPayload)
    });
    const privBlog = createPriv.data.blog;
    const privBlogId = privBlog.id || privBlog._id;

    // Test Scenario 2: Open Newly Created Blog
    const getNewlyCreated = await req(`/blogs/${pubBlogId}`);
    report('Scenario 2: Open Newly Created Blog', 
      getNewlyCreated.ok && getNewlyCreated.data.blog.id === pubBlogId,
      `Retrieved newly created blog "${getNewlyCreated.data.blog.title}" with category ${getNewlyCreated.data.blog.category}`
    );

    // Test Scenario 3: Edit Own Blog (PUT /api/blogs/:id by author)
    const updatedTitle = `Updated: Public Post by Author A ${timestamp}`;
    const updatedContent = 'Updated article content after peer review.';
    const editRes = await req(`/blogs/${pubBlogId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: updatedTitle,
        content: updatedContent,
        category: 'Career Tips'
      })
    });
    report('Scenario 3: Edit Own Blog',
      editRes.ok && editRes.data.blog.title === updatedTitle && editRes.data.blog.category === 'Career Tips',
      `Updated title to "${editRes.data.blog.title}"`
    );

    // Test Scenario 5: Attempt Editing Another User's Blog (Expect 403 Forbidden)
    const editOther = await req(`/blogs/${pubBlogId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ title: 'Malicious modification by User B' })
    });
    report('Scenario 5: Prevent Editing Another User\'s Blog (403 Forbidden)',
      editOther.status === 403,
      `User B was correctly rejected with status ${editOther.status} (${editOther.data?.message})`
    );

    // Test Scenario 7: Open Private Blog as Another User (Expect 403 Forbidden)
    const readPrivateOther = await req(`/blogs/${privBlogId}`, {
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    report('Scenario 7: Open Private Blog as Another User (403 Forbidden)',
      readPrivateOther.status === 403,
      `User B was blocked from accessing Author A\'s private article (${readPrivateOther.data?.message})`
    );

    // Author A can open their own private blog
    const readPrivateOwner = await req(`/blogs/${privBlogId}`, {
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    report('Scenario 7b: Author Reading Own Private Blog',
      readPrivateOwner.ok && (readPrivateOwner.data.blog.isPrivate || readPrivateOwner.data.blog.is_private),
      'Author A successfully accessed their own private blog'
    );

    // Test Scenario 8: Verify Public Blog Visibility (Private blogs hidden from public feed)
    const publicFeedAnon = await req('/blogs');
    const isPrivInPublicFeed = publicFeedAnon.data.blogs.some(b => (b.id || b._id) === privBlogId);
    report('Scenario 8: Public Blog Visibility (Private blogs hidden from public feed)',
      !isPrivInPublicFeed,
      `Private blog ${privBlogId} is not visible in public feed`
    );

    // Test Scenario 9: Verify "My Articles Only" Filter (GET /api/blogs/my-blogs)
    const myBlogs = await req('/blogs/my-blogs', {
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    const myBlogIds = myBlogs.data.blogs.map(b => b.id || b._id);
    const hasMyPub = myBlogIds.includes(pubBlogId);
    const hasMyPriv = myBlogIds.includes(privBlogId);
    report('Scenario 9: "My Articles Only" Filter',
      hasMyPub && hasMyPriv,
      `Retrieved ${myBlogs.data.count} articles owned by Author A, including private notes`
    );

    // Test Scenario 6: Attempt Deleting Another User's Blog (Expect 403 Forbidden)
    const deleteOther = await req(`/blogs/${pubBlogId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    report('Scenario 6: Prevent Deleting Another User\'s Blog (403 Forbidden)',
      deleteOther.status === 403,
      `User B was correctly rejected with status ${deleteOther.status} (${deleteOther.data?.message})`
    );

    // Test Scenario 4: Delete Own Blog (DELETE /api/blogs/:id by author)
    const deleteOwn = await req(`/blogs/${pubBlogId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({})
    });
    report('Scenario 4: Delete Own Blog',
      deleteOwn.ok && deleteOwn.data.id === pubBlogId,
      `Deleted post ${pubBlogId} successfully from MongoDB Atlas`
    );

    // Clean up private blog too
    await req(`/blogs/${privBlogId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` }
    });

    // Test Scenario 10: Verify Dashboard Refresh (Deleted blog no longer present)
    const afterDelete = await req('/blogs');
    const isDeletedBlogPresent = afterDelete.data.blogs.some(b => (b.id || b._id) === pubBlogId);
    report('Scenario 10: Dashboard Refresh Verification',
      !isDeletedBlogPresent,
      'Deleted blog is completely absent from refreshed feed'
    );

  } catch (error) {
    console.error('Unexpected test runner error:', error);
    failed++;
  }

  console.log('\n====================================================');
  console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================\n');
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
