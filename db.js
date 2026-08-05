import mongoose from 'mongoose';

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/dsa_sheet_hub';

export async function connectDB() {
  try {
    const conn = await mongoose.connect(MONGODB_URI);
    console.log(`Connected to MongoDB database at: ${conn.connection.host}/${conn.connection.name}`);
    return conn;
  } catch (error) {
    console.error('Error connecting to MongoDB:', error.message);
    throw error;
  }
}

// User Schema
const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, trim: true },
  email: { type: String, required: true, unique: true, trim: true, lowercase: true },
  password_hash: { type: String, required: true },
  created_at: { type: Date, default: Date.now }
});

// Virtual aliases for password and createdAt compatibility
userSchema.virtual('password').get(function() { return this.password_hash; });
userSchema.virtual('createdAt').get(function() { return this.created_at; });
userSchema.set('toJSON', { virtuals: true });
userSchema.set('toObject', { virtuals: true });

// User Progress Schema
const userProgressSchema = new mongoose.Schema({
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  problem_url: { type: String, required: true },
  completed: { type: Boolean, default: true },
  completed_at: { type: Date, default: Date.now }
});

// Compound unique index for user_id + problem_url
userProgressSchema.index({ user_id: 1, problem_url: 1 }, { unique: true });

// Striver Problems Schema
const striverProblemSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true, index: true },
  question_title: { type: String, default: 'Untitled' },
  difficulty: { type: String, default: 'Medium' },
  lc_link: { type: String, default: null },
  yt_link: { type: String, default: null },
  editorial_link: { type: String, default: null },
  plus_link: { type: String, default: null },
  company_tags: { type: mongoose.Schema.Types.Mixed, default: null },
  topic: { type: mongoose.Schema.Types.Mixed, default: null },
  step: { type: Number },
  substep: { type: Number },
  step_title: { type: String },
  sub_step_title: { type: String }
});

// NeetCode Problems Schema
const neetCodeProblemSchema = new mongoose.Schema({
  id: { type: Number, index: true },
  name: { type: String, required: true },
  difficulty: { type: String, default: 'Medium' },
  category: { type: String, default: 'Uncategorized' },
  slug: { type: String, default: '' },
  leetcode_url: { type: String, default: '' },
  neetcode_url: { type: String, default: '' }
});

export const User = mongoose.model('User', userSchema);
export const UserProgress = mongoose.model('UserProgress', userProgressSchema);
export const StriverProblem = mongoose.model('StriverProblem', striverProblemSchema);
export const NeetCodeProblem = mongoose.model('NeetCodeProblem', neetCodeProblemSchema);
