const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      minlength: [2, 'Name must be at least 2 characters long']
    },
    full_name: {
      type: String,
      trim: true,
      minlength: [2, 'Full name must be at least 2 characters long']
    },
    email: {
      type: String,
      required: [true, 'Email address is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please provide a valid email address']
    },
    phone: {
      type: String,
      default: null,
      trim: true
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [6, 'Password must be at least 6 characters long']
    },
    role: {
      type: String,
      enum: ['student', 'instructor', 'admin', 'Student', 'Instructor', 'Admin'],
      default: 'student',
      trim: true
    },
    createdAt: {
      type: Date,
      default: Date.now
    },
    created_at: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: false,
    versionKey: false
  }
);

// Synchronize name and full_name, and createdAt and created_at before validation
userSchema.pre('validate', function () {
  if (!this.name && this.full_name) {
    this.name = this.full_name;
  }
  if (!this.full_name && this.name) {
    this.full_name = this.name;
  }
  if (!this.name && !this.full_name) {
    this.invalidate('name', 'Name or full_name is required');
  }
  if (this.createdAt && !this.created_at) {
    this.created_at = this.createdAt;
  }
  if (this.created_at && !this.createdAt) {
    this.createdAt = this.created_at;
  }
});

// Virtual for id
userSchema.virtual('id').get(function () {
  return this._id ? this._id.toHexString() : null;
});

// Ensure virtual fields are serialized and sensitive fields are hidden
userSchema.set('toJSON', {
  virtuals: true,
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    ret.name = ret.name || ret.full_name;
    ret.full_name = ret.full_name || ret.name;
    ret.createdAt = ret.createdAt || ret.created_at;
    ret.created_at = ret.created_at || ret.createdAt;
    delete ret.password;
    delete ret.__v;
    return ret;
  }
});

const User = mongoose.models.User || mongoose.model('User', userSchema);

module.exports = User;
