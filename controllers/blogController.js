const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Blog = require('../models/Blog');
const User = require('../models/User');
const { pool } = require('../config/db');
const { connectMongoDB } = require('../config/mongodb');

const JWT_SECRET = process.env.JWT_SECRET || 'thiran_fallback_jwt_secret_key_2026';

async function ensureMongoConnected() {
  if (mongoose.connection.readyState === 1) return true;
  if (process.env.MONGODB_URI) {
    await connectMongoDB();
    return mongoose.connection.readyState === 1;
  }
  return false;
}

/**
 * Format blog object consistently for API consumers
 */
function formatBlogResponse(blogDoc, authorDoc = null) {
  const rawDoc = blogDoc._doc || blogDoc;
  const author = authorDoc || blogDoc.author || blogDoc.user_id || rawDoc.author || rawDoc.user_id || {};
  
  let authorId = '';
  if (author && typeof author === 'object' && (author._id || author.id)) {
    authorId = (author._id || author.id).toString();
  } else if (rawDoc.author) {
    authorId = rawDoc.author.toString();
  } else if (rawDoc.user_id) {
    authorId = rawDoc.user_id.toString();
  } else if (typeof author === 'string') {
    authorId = author;
  }

  const authorName = (author && (author.name || author.full_name)) || blogDoc.author_name || rawDoc.author_name || 'Anonymous Author';
  const authorEmail = (author && author.email) || blogDoc.author_email || rawDoc.author_email || '';
  const authorRole = (author && author.role) || blogDoc.author_role || rawDoc.author_role || 'Student';
  const isPrivate = Boolean(blogDoc.isPrivate || blogDoc.is_private || rawDoc.isPrivate || rawDoc.is_private);

  return {
    id: blogDoc._id ? blogDoc._id.toString() : (blogDoc.id || '').toString(),
    _id: blogDoc._id ? blogDoc._id.toString() : (blogDoc.id || '').toString(),
    title: blogDoc.title || rawDoc.title,
    content: blogDoc.content || rawDoc.content,
    category: blogDoc.category || rawDoc.category || 'General',
    isPrivate,
    is_private: isPrivate,
    author: authorId,
    author_id: authorId,
    author_name: authorName,
    author_email: authorEmail,
    author_role: authorRole,
    createdAt: blogDoc.createdAt || blogDoc.created_at || rawDoc.createdAt || rawDoc.created_at,
    updatedAt: blogDoc.updatedAt || blogDoc.updated_at || rawDoc.updatedAt || rawDoc.updated_at,
    created_at: blogDoc.created_at || blogDoc.createdAt || rawDoc.created_at || rawDoc.createdAt,
    updated_at: blogDoc.updated_at || blogDoc.updatedAt || rawDoc.updated_at || rawDoc.updatedAt
  };
}

/**
 * Create a new blog post
 * POST /api/blogs (Protected by authMiddleware)
 */
async function createBlog(req, res) {
  try {
    const { title, content, category, isPrivate, is_private } = req.body;
    const userId = req.user && req.user.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: User authentication required.'
      });
    }

    if (!title || !title.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Blog title is required and cannot be empty.'
      });
    }

    if (!content || !content.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Blog content is required and cannot be empty.'
      });
    }

    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    const blogCategory = category ? category.trim() : 'General';
    const isPrivateFlag = Boolean(isPrivate || is_private);

    // 1. MongoDB Primary Storage
    if (process.env.MONGODB_URI) {
      const isMongoReady = await ensureMongoConnected();
      if (!isMongoReady) {
        return res.status(503).json({
          success: false,
          message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
        });
      }

      const authorObjectId = mongoose.Types.ObjectId.isValid(userId)
        ? new mongoose.Types.ObjectId(userId)
        : null;

      const newBlog = await Blog.create({
        author: authorObjectId,
        user_id: authorObjectId,
        title: trimmedTitle,
        content: trimmedContent,
        category: blogCategory,
        isPrivate: isPrivateFlag,
        is_private: isPrivateFlag,
        createdAt: new Date(),
        updatedAt: new Date()
      });

      const populatedBlog = await Blog.findById(newBlog._id).populate(
        'author',
        'name full_name email role'
      );

      return res.status(201).json({
        success: true,
        message: 'Blog post created successfully in MongoDB.',
        blog: formatBlogResponse(populatedBlog)
      });
    }

    // 2. MySQL / In-memory Fallback
    const [result] = await pool.query(
      'INSERT INTO blogs (user_id, title, content, category, is_private) VALUES (?, ?, ?, ?, ?)',
      [userId, trimmedTitle, trimmedContent, blogCategory, isPrivateFlag]
    );

    const blogId = result.insertId;

    const [rows] = await pool.query(
      `SELECT 
        b.id, 
        b.title, 
        b.content, 
        b.category,
        b.is_private,
        b.created_at, 
        b.updated_at,
        u.id AS author_id, 
        u.full_name AS author_name, 
        u.email AS author_email
      FROM blogs b
      INNER JOIN users u ON b.user_id = u.id
      WHERE b.id = ?`,
      [blogId]
    );

    return res.status(201).json({
      success: true,
      message: 'Blog post created successfully.',
      blog: {
        ...rows[0],
        isPrivate: isPrivateFlag,
        is_private: isPrivateFlag
      }
    });
  } catch (error) {
    console.error('[Create Blog Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Server error occurred while creating blog post.',
      error: error.message
    });
  }
}

/**
 * Get all blogs with author information
 * GET /api/blogs
 */
async function getAllBlogs(req, res) {
  try {
    const { category, search } = req.query;

    // Optional user identification from Authorization header
    let requesterId = null;
    let requesterRole = null;
    let requesterEmail = null;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, JWT_SECRET);
        requesterId = decoded.id || decoded._id;
        requesterRole = decoded.role;
        requesterEmail = (decoded.email || '').toLowerCase();
      } catch (_) {}
    }

    const isAdmin = requesterRole && requesterRole.toLowerCase() === 'admin';

    // 1. MongoDB Primary Retrieval
    if (process.env.MONGODB_URI) {
      const isMongoReady = await ensureMongoConnected();
      if (!isMongoReady) {
        return res.status(503).json({
          success: false,
          message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
        });
      }

      const conditions = [];

      // Privacy visibility filter:
      // Admins see all; regular/anonymous users see all public blogs PLUS any private blogs they author (verified by ID)
      if (!isAdmin) {
        const authorConditions = [
          { isPrivate: { $ne: true }, is_private: { $ne: true } }
        ];
        if (requesterId) {
          authorConditions.push({ author: requesterId });
          authorConditions.push({ user_id: requesterId });
          if (mongoose.Types.ObjectId.isValid(requesterId)) {
            const reqObjId = new mongoose.Types.ObjectId(requesterId);
            authorConditions.push({ author: reqObjId });
            authorConditions.push({ user_id: reqObjId });
          }
        }
        conditions.push({ $or: authorConditions });
      }

      if (category && category !== 'All') {
        conditions.push({ category: new RegExp(`^${category}$`, 'i') });
      }
      if (search && search.trim()) {
        conditions.push({ title: { $regex: search.trim(), $options: 'i' } });
      }

      const query = conditions.length > 0 ? { $and: conditions } : {};

      const blogs = await Blog.find(query)
        .sort({ createdAt: -1, created_at: -1 })
        .populate('author', 'name full_name email role')
        .populate('user_id', 'name full_name email role');

      const formattedBlogs = blogs.map(b => formatBlogResponse(b));

      return res.status(200).json({
        success: true,
        count: formattedBlogs.length,
        blogs: formattedBlogs
      });
    }

    // 2. MySQL / In-memory Fallback
    const [blogs] = await pool.query(
      `SELECT 
        b.id, 
        b.title, 
        b.content, 
        b.category,
        b.is_private,
        b.created_at, 
        b.updated_at,
        u.id AS author_id, 
        u.full_name AS author_name, 
        u.email AS author_email
      FROM blogs b
      INNER JOIN users u ON b.user_id = u.id
      ORDER BY b.created_at DESC`
    );

    let filteredBlogs = blogs;
    if (!isAdmin) {
      filteredBlogs = filteredBlogs.filter(b => {
        const isPriv = Boolean(b.is_private || b.isPrivate);
        if (!isPriv) return true;
        if (requesterId && b.author_id && b.author_id.toString() === requesterId.toString()) return true;
        return false;
      });
    }
    if (category && category !== 'All') {
      filteredBlogs = filteredBlogs.filter(b => (b.category || 'General').toLowerCase() === category.toLowerCase());
    }
    if (search && search.trim()) {
      const s = search.trim().toLowerCase();
      filteredBlogs = filteredBlogs.filter(b => (b.title || '').toLowerCase().includes(s));
    }

    return res.status(200).json({
      success: true,
      count: filteredBlogs.length,
      blogs: filteredBlogs
    });
  } catch (error) {
    console.error('[Get All Blogs Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Server error occurred while retrieving blogs.',
      error: error.message
    });
  }
}

/**
 * Get blogs authored by the authenticated user
 * GET /api/blogs/my-blogs (Protected by authMiddleware)
 */
async function getMyBlogs(req, res) {
  try {
    const userId = req.user && req.user.id;
    const userEmail = (req.user && req.user.email) ? req.user.email.toLowerCase() : '';

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: User authentication required.'
      });
    }

    const { category, search } = req.query;

    // 1. MongoDB Primary Retrieval
    if (process.env.MONGODB_URI) {
      const isMongoReady = await ensureMongoConnected();
      if (!isMongoReady) {
        return res.status(503).json({
          success: false,
          message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
        });
      }

      const authorObjectId = mongoose.Types.ObjectId.isValid(userId)
        ? new mongoose.Types.ObjectId(userId)
        : null;

      const userConditions = [
        { author: userId },
        { user_id: userId },
        ...(authorObjectId ? [{ author: authorObjectId }, { user_id: authorObjectId }] : [])
      ];

      const conditions = [{ $or: userConditions }];

      if (category && category !== 'All') {
        conditions.push({ category: new RegExp(`^${category}$`, 'i') });
      }
      if (search && search.trim()) {
        conditions.push({ title: { $regex: search.trim(), $options: 'i' } });
      }

      const query = { $and: conditions };

      const blogs = await Blog.find(query)
        .sort({ createdAt: -1, created_at: -1 })
        .populate('author', 'name full_name email role')
        .populate('user_id', 'name full_name email role');

      const formattedBlogs = blogs.map(b => formatBlogResponse(b));

      return res.status(200).json({
        success: true,
        count: formattedBlogs.length,
        blogs: formattedBlogs
      });
    }

    // 2. MySQL / In-memory Fallback
    const [blogs] = await pool.query(
      `SELECT 
        b.id, 
        b.title, 
        b.content, 
        b.category,
        b.is_private,
        b.created_at, 
        b.updated_at,
        u.id AS author_id, 
        u.full_name AS author_name, 
        u.email AS author_email
      FROM blogs b
      INNER JOIN users u ON b.user_id = u.id
      WHERE b.user_id = ?
      ORDER BY b.created_at DESC`,
      [userId]
    );

    let filteredBlogs = blogs;
    if (category && category !== 'All') {
      filteredBlogs = filteredBlogs.filter(b => (b.category || 'General').toLowerCase() === category.toLowerCase());
    }
    if (search && search.trim()) {
      const s = search.trim().toLowerCase();
      filteredBlogs = filteredBlogs.filter(b => (b.title || '').toLowerCase().includes(s));
    }

    return res.status(200).json({
      success: true,
      count: filteredBlogs.length,
      blogs: filteredBlogs
    });
  } catch (error) {
    console.error('[Get My Blogs Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Server error occurred while retrieving user blogs.',
      error: error.message
    });
  }
}

/**
 * Get single blog by ID
 * GET /api/blogs/:id
 */
async function getBlogById(req, res) {
  try {
    const rawId = req.params.id ? req.params.id.trim() : '';

    if (!rawId) {
      return res.status(400).json({
        success: false,
        message: 'Blog ID is required.'
      });
    }

    // Optional user identification from Authorization header if present
    let requesterId = null;
    let requesterRole = null;
    let requesterEmail = null;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, JWT_SECRET);
        requesterId = (decoded.id || decoded._id || '').toString();
        requesterRole = decoded.role;
        requesterEmail = (decoded.email || '').toLowerCase();
      } catch (_) {}
    }

    // 1. MongoDB Primary Retrieval
    if (process.env.MONGODB_URI) {
      const isMongoReady = await ensureMongoConnected();
      if (!isMongoReady) {
        return res.status(503).json({
          success: false,
          message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
        });
      }

      if (mongoose.Types.ObjectId.isValid(rawId)) {
        const blog = await Blog.findById(rawId)
          .populate('author', 'name full_name email role')
          .populate('user_id', 'name full_name email role');

        if (blog) {
          // Check private blog access
          if (blog.isPrivate || blog.is_private) {
            const rawDoc = blog._doc || blog;
            const authorObj = blog.author || blog.user_id || rawDoc.author || rawDoc.user_id;
            let authorId = '';
            if (authorObj) {
              authorId = (authorObj._id || authorObj.id || authorObj).toString();
            }
            let authorEmail = '';
            if (authorObj && authorObj.email) {
              authorEmail = authorObj.email.toLowerCase();
            } else if (blog.author_email || rawDoc.author_email) {
              authorEmail = (blog.author_email || rawDoc.author_email).toLowerCase();
            }

            const isIdMatch = Boolean(requesterId && authorId && (requesterId.toLowerCase() === authorId.toLowerCase()));
            const isAdmin = Boolean(requesterRole && requesterRole.toLowerCase() === 'admin');

            if (!isIdMatch && !isAdmin) {
              return res.status(403).json({
                success: false,
                message: 'Forbidden: This blog post is private and can only be viewed by its author.'
              });
            }
          }

          return res.status(200).json({
            success: true,
            blog: formatBlogResponse(blog)
          });
        }
      }
    }

    // 2. MySQL / In-memory Fallback
    const blogId = parseInt(rawId, 10);
    if (isNaN(blogId)) {
      return res.status(404).json({
        success: false,
        message: `Blog with ID ${rawId} not found.`
      });
    }

    const [rows] = await pool.query(
      `SELECT 
        b.id, 
        b.title, 
        b.content, 
        b.category,
        b.is_private,
        b.created_at, 
        b.updated_at,
        u.id AS author_id, 
        u.full_name AS author_name, 
        u.email AS author_email
      FROM blogs b
      INNER JOIN users u ON b.user_id = u.id
      WHERE b.id = ?`,
      [blogId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Blog with ID ${blogId} not found.`
      });
    }

    const foundBlog = rows[0];
    if (foundBlog.isPrivate || foundBlog.is_private) {
      const isIdMatch = Boolean(requesterId && foundBlog.author_id && (requesterId.toString() === foundBlog.author_id.toString()));
      const isAdmin = Boolean(requesterRole && requesterRole.toLowerCase() === 'admin');
      if (!isIdMatch && !isAdmin) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden: This blog post is private and can only be viewed by its author.'
        });
      }
    }

    return res.status(200).json({
      success: true,
      blog: {
        ...foundBlog,
        isPrivate: Boolean(foundBlog.is_private),
        is_private: Boolean(foundBlog.is_private)
      }
    });
  } catch (error) {
    console.error('[Get Blog By ID Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Server error occurred while retrieving blog details.',
      error: error.message
    });
  }
}

/**
 * Update blog details
 * PUT /api/blogs/:id (Protected by authMiddleware)
 */
async function updateBlog(req, res) {
  try {
    const rawId = req.params.id ? req.params.id.trim() : '';
    const userId = req.user && req.user.id;
    const userEmail = (req.user && req.user.email) ? req.user.email.toLowerCase() : '';
    const userRole = (req.user && req.user.role) || 'student';
    const { title, content, category, isPrivate, is_private } = req.body;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: User authentication required.'
      });
    }

    if (!rawId) {
      return res.status(400).json({
        success: false,
        message: 'Blog ID is required.'
      });
    }

    if (!title && !content && !category && typeof isPrivate === 'undefined' && typeof is_private === 'undefined') {
      return res.status(400).json({
        success: false,
        message: 'Please provide at least one field to update (title, content, category, or isPrivate).'
      });
    }

    // 1. MongoDB Primary Update
    if (process.env.MONGODB_URI) {
      const isMongoReady = await ensureMongoConnected();
      if (!isMongoReady) {
        return res.status(503).json({
          success: false,
          message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
        });
      }

      if (mongoose.Types.ObjectId.isValid(rawId)) {
        const blog = await Blog.findById(rawId);
        if (!blog) {
          return res.status(404).json({
            success: false,
            message: `Blog with ID ${rawId} not found.`
          });
        }

        // Check author authorization strictly by verified JWT user ID or trusted admin role
        const rawDoc = blog._doc || blog;
        const authorObj = blog.author || blog.user_id || rawDoc.author || rawDoc.user_id;
        let authorId = '';
        if (authorObj) {
          authorId = (authorObj._id || authorObj.id || authorObj).toString();
        }

        const isIdMatch = Boolean(userId && authorId && (authorId.toLowerCase() === userId.toString().toLowerCase()));
        const isAdmin = Boolean(userRole && userRole.toLowerCase() === 'admin');

        if (!isIdMatch && !isAdmin) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: You do not have permission to modify this blog post.'
          });
        }

        if (title && title.trim()) blog.title = title.trim();
        if (content && content.trim()) blog.content = content.trim();
        if (category && category.trim()) blog.category = category.trim();
        if (typeof isPrivate !== 'undefined') {
          blog.isPrivate = Boolean(isPrivate);
          blog.is_private = Boolean(isPrivate);
        } else if (typeof is_private !== 'undefined') {
          blog.isPrivate = Boolean(is_private);
          blog.is_private = Boolean(is_private);
        }
        blog.updatedAt = new Date();
        blog.updated_at = new Date();

        await blog.save();

        const populatedBlog = await Blog.findById(blog._id)
          .populate('author', 'name full_name email role')
          .populate('user_id', 'name full_name email role');

        return res.status(200).json({
          success: true,
          message: 'Blog post updated successfully in MongoDB.',
          blog: formatBlogResponse(populatedBlog)
        });
      }
    }

    // 2. MySQL / In-memory Fallback
    const blogId = parseInt(rawId, 10);
    if (isNaN(blogId)) {
      return res.status(404).json({
        success: false,
        message: `Blog with ID ${rawId} not found.`
      });
    }

    const [rows] = await pool.query(
      `SELECT b.*, u.email as author_email FROM blogs b LEFT JOIN users u ON b.user_id = u.id WHERE b.id = ?`,
      [blogId]
    );
    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Blog with ID ${blogId} not found.`
      });
    }

    const existingBlog = rows[0];
    const isIdMatch = Boolean(userId && existingBlog.user_id && (existingBlog.user_id.toString() === userId.toString()));
    const isAdmin = Boolean(userRole && userRole.toLowerCase() === 'admin');

    if (!isIdMatch && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You do not have permission to modify this blog post.'
      });
    }

    const updatedTitle = title ? title.trim() : existingBlog.title;
    const updatedContent = content ? content.trim() : existingBlog.content;
    const updatedCategory = category ? category.trim() : (existingBlog.category || 'General');
    const updatedPrivate = typeof isPrivate !== 'undefined'
      ? (isPrivate ? 1 : 0)
      : (typeof is_private !== 'undefined' ? (is_private ? 1 : 0) : (existingBlog.is_private || 0));

    await pool.query(
      'UPDATE blogs SET title = ?, content = ?, category = ?, is_private = ? WHERE id = ?',
      [updatedTitle, updatedContent, updatedCategory, updatedPrivate, blogId]
    );

    return res.status(200).json({
      success: true,
      message: 'Blog post updated successfully.',
      blog: {
        id: blogId,
        title: updatedTitle,
        content: updatedContent,
        category: updatedCategory,
        isPrivate: Boolean(updatedPrivate),
        is_private: Boolean(updatedPrivate),
        author_id: existingBlog.user_id,
        updated_at: new Date()
      }
    });
  } catch (error) {
    console.error('[Update Blog Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Server error occurred while updating blog post.',
      error: error.message
    });
  }
}

/**
 * Delete a blog post
 * DELETE /api/blogs/:id (Protected by authMiddleware)
 */
async function deleteBlog(req, res) {
  try {
    const rawId = req.params.id ? req.params.id.trim() : '';
    const userId = req.user && req.user.id;
    const userEmail = (req.user && req.user.email) ? req.user.email.toLowerCase() : '';
    const userRole = (req.user && req.user.role) || 'student';

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized: User authentication required.'
      });
    }

    if (!rawId) {
      return res.status(400).json({
        success: false,
        message: 'Blog ID is required.'
      });
    }

    // 1. MongoDB Primary Deletion
    if (process.env.MONGODB_URI) {
      const isMongoReady = await ensureMongoConnected();
      if (!isMongoReady) {
        return res.status(503).json({
          success: false,
          message: 'Database Unavailable: MongoDB Atlas is currently not connected. Please verify database connectivity.'
        });
      }

      if (mongoose.Types.ObjectId.isValid(rawId)) {
        const blog = await Blog.findById(rawId);
        if (!blog) {
          return res.status(404).json({
            success: false,
            message: `Blog with ID ${rawId} not found.`
          });
        }

        const rawDoc = blog._doc || blog;
        const authorObj = blog.author || blog.user_id || rawDoc.author || rawDoc.user_id;
        let authorId = '';
        if (authorObj) {
          authorId = (authorObj._id || authorObj.id || authorObj).toString();
        }

        const isIdMatch = Boolean(userId && authorId && (authorId.toLowerCase() === userId.toString().toLowerCase()));
        const isAdmin = Boolean(userRole && userRole.toLowerCase() === 'admin');

        if (!isIdMatch && !isAdmin) {
          return res.status(403).json({
            success: false,
            message: 'Forbidden: You do not have permission to delete this blog post.'
          });
        }

        await Blog.findByIdAndDelete(rawId);

        return res.status(200).json({
          success: true,
          message: 'Blog post deleted successfully from MongoDB.',
          id: rawId
        });
      }
    }

    // 2. MySQL / In-memory Fallback
    const blogId = parseInt(rawId, 10);
    if (isNaN(blogId)) {
      return res.status(404).json({
        success: false,
        message: `Blog with ID ${rawId} not found.`
      });
    }

    const [rows] = await pool.query(
      `SELECT b.*, u.email as author_email FROM blogs b LEFT JOIN users u ON b.user_id = u.id WHERE b.id = ?`,
      [blogId]
    );
    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: `Blog with ID ${blogId} not found.`
      });
    }

    const existingBlog = rows[0];
    const isIdMatch = Boolean(userId && existingBlog.user_id && (existingBlog.user_id.toString() === userId.toString()));
    const isAdmin = Boolean(userRole && userRole.toLowerCase() === 'admin');

    if (!isIdMatch && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: You do not have permission to delete this blog post.'
      });
    }

    await pool.query('DELETE FROM blogs WHERE id = ?', [blogId]);

    return res.status(200).json({
      success: true,
      message: 'Blog post deleted successfully.',
      id: blogId
    });
  } catch (error) {
    console.error('[Delete Blog Error]', error);
    return res.status(500).json({
      success: false,
      message: 'Server error occurred while deleting blog post.',
      error: error.message
    });
  }
}

module.exports = {
  createBlog,
  getAllBlogs,
  getMyBlogs,
  getBlogById,
  updateBlog,
  deleteBlog
};
