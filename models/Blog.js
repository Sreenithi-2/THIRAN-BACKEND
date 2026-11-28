const mongoose = require('mongoose');

const blogSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Blog title is required'],
      trim: true
    },
    content: {
      type: String,
      required: [true, 'Blog content is required'],
      trim: true
    },
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    user_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    category: {
      type: String,
      default: 'General',
      trim: true
    },
    isPrivate: {
      type: Boolean,
      default: false
    },
    is_private: {
      type: Boolean,
      default: false
    },
    createdAt: {
      type: Date,
      default: Date.now
    },
    updatedAt: {
      type: Date,
      default: Date.now
    },
    created_at: {
      type: Date,
      default: Date.now
    },
    updated_at: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: false,
    versionKey: false
  }
);

// Synchronize author & user_id, and timestamps before validation
blogSchema.pre('validate', function () {
  if (!this.author && this.user_id) {
    this.author = this.user_id;
  }
  if (!this.user_id && this.author) {
    this.user_id = this.author;
  }
  if (!this.author && !this.user_id) {
    this.invalidate('author', 'Author / user_id is required');
  }
  if (this.isPrivate !== undefined && this.is_private === undefined) {
    this.is_private = this.isPrivate;
  }
  if (this.is_private !== undefined && this.isPrivate === undefined) {
    this.isPrivate = this.is_private;
  }
  if (this.createdAt && !this.created_at) {
    this.created_at = this.createdAt;
  }
  if (this.created_at && !this.createdAt) {
    this.createdAt = this.created_at;
  }
  if (this.updatedAt && !this.updated_at) {
    this.updated_at = this.updatedAt;
  }
  if (this.updated_at && !this.updatedAt) {
    this.updatedAt = this.updated_at;
  }
});

// Virtual for id
blogSchema.virtual('id').get(function () {
  return this._id ? this._id.toHexString() : null;
});

// Ensure virtual fields are serialized
blogSchema.set('toJSON', {
  virtuals: true,
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    ret.createdAt = ret.createdAt || ret.created_at;
    ret.created_at = ret.created_at || ret.createdAt;
    ret.updatedAt = ret.updatedAt || ret.updated_at;
    ret.updated_at = ret.updated_at || ret.updatedAt;
    delete ret.__v;
    return ret;
  }
});

const Blog = mongoose.models.Blog || mongoose.model('Blog', blogSchema);

module.exports = Blog;
