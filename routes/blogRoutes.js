const express = require('express');
const router = express.Router();
const blogController = require('../controllers/blogController');
const authenticateToken = require('../middleware/authMiddleware');

// Public: Get all blogs
router.get('/', blogController.getAllBlogs);

// Protected: Get blogs authored by the authenticated user (Module 05)
router.get('/my-blogs', authenticateToken, blogController.getMyBlogs);
router.get('/user/me', authenticateToken, blogController.getMyBlogs);

// Public: Get single blog by id
router.get('/:id', blogController.getBlogById);

// Protected: Create a new blog (requires JWT token)
router.post('/', authenticateToken, blogController.createBlog);

// Protected: Update blog details (requires JWT token)
router.put('/:id', authenticateToken, blogController.updateBlog);

// Protected: Delete blog post (requires JWT token)
router.delete('/:id', authenticateToken, blogController.deleteBlog);

module.exports = router;
