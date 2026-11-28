const mysql = require('mysql2/promise');
const dotenv = require('dotenv');

dotenv.config();

// Configuration
const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'thiran_db',
  port: parseInt(process.env.DB_PORT, 10) || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0
};

// Create real MySQL pool
let realPool = null;
let isDbConnected = false;
let connectionErrorMessage = '';

try {
  realPool = mysql.createPool(dbConfig);
} catch (err) {
  console.warn('[Database] Initial MySQL pool creation notice:', err.message);
}

// In-memory persistent data store for graceful fallback when MySQL requires configuration
const fallbackStore = {
  users: [],
  blogs: [],
  userNextId: 1,
  blogNextId: 1
};

/**
 * Fallback query engine: supports parameterized SQL statements
 */
function executeFallbackQuery(sql, params = []) {
  const normalizedSql = sql.trim().replace(/\s+/g, ' ');

  // 1. SELECT id FROM users WHERE email = ?
  if (/^SELECT id FROM users WHERE email = \?/i.test(normalizedSql)) {
    const email = (params[0] || '').toLowerCase();
    const rows = fallbackStore.users.filter(u => u.email.toLowerCase() === email);
    return [rows.map(u => ({ id: u.id }))];
  }

  // 2. INSERT INTO users (full_name, email, phone, password, role)
  if (/^INSERT INTO users/i.test(normalizedSql)) {
    const full_name = params[0];
    const email = params[1];
    const phone = params[2] || null;
    const password = params[3];
    const role = (params.length > 4 ? params[4] : 'student') || 'student';
    const newUser = {
      id: fallbackStore.userNextId++,
      full_name,
      email: email.toLowerCase(),
      phone,
      password,
      role: role.toLowerCase(),
      created_at: new Date()
    };
    fallbackStore.users.push(newUser);
    return [{ insertId: newUser.id, affectedRows: 1 }];
  }

  // 3. SELECT id, full_name, email, phone, role, created_at FROM users WHERE id = ?
  if (/^SELECT id, full_name, email, phone, (?:role, )?created_at FROM users WHERE id = \?/i.test(normalizedSql)) {
    const id = parseInt(params[0], 10);
    const user = fallbackStore.users.find(u => u.id === id);
    if (!user) return [[]];
    const { password, ...safe } = user;
    return [[{ ...safe, role: safe.role || 'student' }]];
  }

  // 4. SELECT id, full_name, email, phone, password, role, created_at FROM users WHERE email = ?
  if (/^SELECT .* FROM users WHERE email = \?/i.test(normalizedSql)) {
    const email = (params[0] || '').toLowerCase();
    const user = fallbackStore.users.find(u => u.email.toLowerCase() === email);
    return user ? [[{ ...user, role: user.role || 'student' }]] : [[]];
  }

  // 5. INSERT INTO blogs (user_id, title, content, category, is_private)
  if (/^INSERT INTO blogs/i.test(normalizedSql)) {
    const user_id = params[0];
    const title = params[1];
    const content = params[2];
    const category = params[3] || 'General';
    const isPrivate = Boolean(params[4]);
    const newBlog = {
      id: fallbackStore.blogNextId++,
      user_id: parseInt(user_id, 10),
      title,
      content,
      category,
      isPrivate,
      is_private: isPrivate,
      created_at: new Date(),
      updated_at: new Date()
    };
    fallbackStore.blogs.push(newBlog);
    return [{ insertId: newBlog.id, affectedRows: 1 }];
  }

  // 5B. SELECT * FROM blogs WHERE id = ?
  if (/^SELECT \* FROM blogs WHERE id = \?/i.test(normalizedSql)) {
    const id = parseInt(params[0], 10);
    const blog = fallbackStore.blogs.find(b => b.id === id);
    return blog ? [[{ ...blog }]] : [[]];
  }

  // 6. SELECT ... FROM blogs b JOIN/INNER JOIN users u ... WHERE b.id = ?
  if (/FROM blogs b (?:INNER )?JOIN users u .* WHERE b\.id = \?/i.test(normalizedSql)) {
    const id = parseInt(params[0], 10);
    const blog = fallbackStore.blogs.find(b => b.id === id);
    if (!blog) return [[]];
    const user = fallbackStore.users.find(u => u.id === blog.user_id) || { full_name: 'Unknown', email: '' };
    return [[{
      id: blog.id,
      title: blog.title,
      content: blog.content,
      category: blog.category || 'General',
      isPrivate: Boolean(blog.isPrivate || blog.is_private),
      is_private: Boolean(blog.isPrivate || blog.is_private),
      created_at: blog.created_at,
      updated_at: blog.updated_at,
      author_id: blog.user_id,
      author_name: user.full_name,
      author_email: user.email
    }]];
  }

  // 7A. SELECT ... FROM blogs b JOIN/INNER JOIN users u WHERE b.user_id = ? ORDER BY b.created_at DESC
  if (/FROM blogs b (?:INNER )?JOIN users u .* WHERE b\.user_id = \?/i.test(normalizedSql)) {
    const userId = parseInt(params[0], 10);
    const blogs = [...fallbackStore.blogs]
      .filter(b => b.user_id === userId)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .map(b => {
        const user = fallbackStore.users.find(u => u.id === b.user_id) || { full_name: 'Unknown', email: '' };
        return {
          id: b.id,
          title: b.title,
          content: b.content,
          category: b.category || 'General',
          isPrivate: Boolean(b.isPrivate || b.is_private),
          is_private: Boolean(b.isPrivate || b.is_private),
          created_at: b.created_at,
          updated_at: b.updated_at,
          author_id: b.user_id,
          author_name: user.full_name,
          author_email: user.email
        };
      });
    return [blogs];
  }

  // 7B. SELECT ... FROM blogs b JOIN/INNER JOIN users u ORDER BY b.created_at DESC
  if (/FROM blogs b (?:INNER )?JOIN users u .* ORDER BY b\.created_at DESC/i.test(normalizedSql)) {
    const blogs = [...fallbackStore.blogs]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .map(b => {
        const user = fallbackStore.users.find(u => u.id === b.user_id) || { full_name: 'Unknown', email: '' };
        return {
          id: b.id,
          title: b.title,
          content: b.content,
          category: b.category || 'General',
          isPrivate: Boolean(b.isPrivate || b.is_private),
          is_private: Boolean(b.isPrivate || b.is_private),
          created_at: b.created_at,
          updated_at: b.updated_at,
          author_id: b.user_id,
          author_name: user.full_name,
          author_email: user.email
        };
      });
    return [blogs];
  }

  // 8. UPDATE blogs SET ... WHERE id = ?
  if (/^UPDATE blogs/i.test(normalizedSql)) {
    const id = parseInt(params[params.length - 1], 10);
    const blogIndex = fallbackStore.blogs.findIndex(b => b.id === id);
    if (blogIndex === -1) return [{ affectedRows: 0 }];
    if (params.length === 3) {
      fallbackStore.blogs[blogIndex].title = params[0];
      fallbackStore.blogs[blogIndex].content = params[1];
    } else if (params.length >= 4) {
      fallbackStore.blogs[blogIndex].title = params[0];
      fallbackStore.blogs[blogIndex].content = params[1];
      fallbackStore.blogs[blogIndex].category = params[2];
    }
    fallbackStore.blogs[blogIndex].updated_at = new Date();
    return [{ affectedRows: 1 }];
  }

  // 9. DELETE FROM blogs WHERE id = ?
  if (/^DELETE FROM blogs WHERE id = \?/i.test(normalizedSql)) {
    const id = parseInt(params[0], 10);
    const blogIndex = fallbackStore.blogs.findIndex(b => b.id === id);
    if (blogIndex === -1) return [{ affectedRows: 0 }];
    fallbackStore.blogs.splice(blogIndex, 1);
    return [{ affectedRows: 1 }];
  }

  console.warn('[Database Fallback] Unhandled fallback query:', normalizedSql);
  return [[]];
}

/**
 * Unified pool interface
 */
const pool = {
  async query(sql, params) {
    if (isDbConnected && realPool) {
      try {
        return await realPool.query(sql, params);
      } catch (err) {
        console.error('[MySQL Query Error]', err.message);
        throw err;
      }
    } else {
      // Use fallback store
      return executeFallbackQuery(sql, params);
    }
  },

  async getConnection() {
    if (isDbConnected && realPool) {
      return await realPool.getConnection();
    }
    // Return dummy connection object for health check
    return {
      release: () => {}
    };
  }
};

/**
 * Test real MySQL connectivity
 */
async function testConnection() {
  if (!realPool) {
    isDbConnected = false;
    connectionErrorMessage = 'MySQL pool not initialized';
    return false;
  }

  try {
    const connection = await realPool.getConnection();
    isDbConnected = true;
    connectionErrorMessage = '';
    console.log(`[Database] Successfully connected to MySQL at ${dbConfig.host}:${dbConfig.port}/${dbConfig.database}`);
    connection.release();
    return true;
  } catch (error) {
    isDbConnected = false;
    connectionErrorMessage = error.message;
    console.warn(`[Database Notice] Could not connect to MySQL Server (${error.code || error.message}).`);
    console.warn('[Database Notice] Operating in fallback memory mode. Configure MySQL credentials in backend/.env to connect to live MySQL.');
    return false;
  }
}

function getDbStatus() {
  return {
    connected: isDbConnected,
    mode: isDbConnected ? 'MySQL Live' : 'Fallback Mode (Configure MySQL in .env)',
    error: connectionErrorMessage || null,
    config: {
      host: dbConfig.host,
      port: dbConfig.port,
      user: dbConfig.user,
      database: dbConfig.database
    }
  };
}

module.exports = {
  pool,
  testConnection,
  getDbStatus
};
