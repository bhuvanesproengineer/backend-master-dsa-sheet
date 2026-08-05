import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { fileURLToPath } from 'url';
import path from 'path';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { connectDB, User, UserProgress, StriverProblem, NeetCodeProblem } from './db.js';
import { seedDatabaseIfNeeded, normalizeUrl } from './seeder.js';
import { authenticateToken, JWT_SECRET } from './middleware/auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// Serve static frontend files
app.use(express.static(path.join(__dirname, '../frontend/dist')));
app.use(express.static(path.join(__dirname, '../frontend')));

// Helper: Fetch all problems and compute derived sets for a specific user ID
async function getProcessedDatasets(userId) {
  const striverRows = await StriverProblem.find({}).lean();
  const neetcodeRows = await NeetCodeProblem.find({}).lean();
  const progressRows = userId
    ? await UserProgress.find({ user_id: userId, completed: true }).lean()
    : [];

  const completedSet = new Set(progressRows.map(r => normalizeUrl(r.problem_url)));

  // Map normalized LC URLs
  const striverUrlMap = new Map();
  striverRows.forEach(p => {
    if (p.lc_link && p.lc_link.trim() !== '') {
      const norm = normalizeUrl(p.lc_link);
      if (norm) striverUrlMap.set(norm, p);
    }
  });

  const neetcodeUrlMap = new Map();
  neetcodeRows.forEach(p => {
    const norm = normalizeUrl(p.leetcode_url);
    if (norm) neetcodeUrlMap.set(norm, p);
  });

  // Calculate intersection and unique sets
  const commonUrls = new Set();
  neetcodeUrlMap.forEach((_, url) => {
    if (striverUrlMap.has(url)) {
      commonUrls.add(url);
    }
  });

  // NeetCode Problems with solved flag
  const neetcode = neetcodeRows.map(p => {
    const norm = normalizeUrl(p.leetcode_url);
    return {
      ...p,
      isLeetcodeAvailable: true,
      completed: completedSet.has(norm),
      isCommon: commonUrls.has(norm)
    };
  });

  // Striver Problems with explicit isLeetcodeAvailable flag
  const striver = striverRows.map(p => {
    const rawLcLink = p.lc_link && p.lc_link.trim() !== '' ? p.lc_link.trim() : null;
    const isLeetcodeAvailable = Boolean(rawLcLink);
    const norm = isLeetcodeAvailable ? normalizeUrl(rawLcLink) : '';

    return {
      ...p,
      lc_link: rawLcLink,
      leetcode_url: rawLcLink,
      isLeetcodeAvailable,
      completed: norm ? completedSet.has(norm) : false,
      isCommon: norm ? commonUrls.has(norm) : false
    };
  });

  // Common Problems
  const common = neetcode
    .filter(p => commonUrls.has(normalizeUrl(p.leetcode_url)))
    .map(p => {
      const norm = normalizeUrl(p.leetcode_url);
      const striverP = striverUrlMap.get(norm);
      return {
        id: p.id,
        name: p.name,
        question_title: p.name,
        difficulty: p.difficulty,
        category: p.category,
        leetcode_url: p.leetcode_url,
        lc_link: p.leetcode_url,
        isLeetcodeAvailable: true,
        neetcode_url: p.neetcode_url,
        yt_link: striverP?.yt_link || null,
        editorial_link: striverP?.editorial_link || null,
        plus_link: striverP?.plus_link || null,
        completed: completedSet.has(norm),
        sources: ['NeetCode', 'Striver']
      };
    });

  // Only NeetCode
  const onlyNeetcode = neetcode
    .filter(p => !commonUrls.has(normalizeUrl(p.leetcode_url)))
    .map(p => ({
      ...p,
      sources: ['NeetCode Only']
    }));

  // Only Striver
  const onlyStriver = striver
    .filter(p => !p.lc_link || !commonUrls.has(normalizeUrl(p.lc_link)))
    .map(p => ({
      ...p,
      sources: ['Striver Only']
    }));

  return {
    neetcode,
    striver,
    common,
    onlyNeetcode,
    onlyStriver,
    completedSet
  };
}

// ---------------------------------------------------------------------------
// AUTHENTICATION API ENDPOINTS
// ---------------------------------------------------------------------------

// Helper: Escape regex special characters
function escapeRegex(str) {
  if (!str || typeof str !== 'string') return '';
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Signup
app.post('/api/auth/signup', async (req, res) => {
  const { username, email, password, confirmPassword } = req.body || {};

  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Username, email, and password are required' });
  }

  if (password !== confirmPassword) {
    return res.status(400).json({ error: 'Passwords do not match' });
  }

  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long' });
  }

  try {
    const cleanUsername = String(username).trim();
    const cleanEmail = String(email).trim().toLowerCase();

    // Check if username already exists
    const existingUsername = await User.findOne({
      username: new RegExp(`^${escapeRegex(cleanUsername)}$`, 'i')
    }).lean();

    if (existingUsername) {
      return res.status(400).json({ error: 'Username is already taken' });
    }

    // Check if email already exists
    const existingEmail = await User.findOne({
      email: cleanEmail
    }).lean();

    if (existingEmail) {
      return res.status(400).json({ error: 'Email is already registered' });
    }

    // Hash password
    const password_hash = await bcrypt.hash(String(password), 10);

    // Create user in MongoDB
    const newUser = await User.create({
      username: cleanUsername,
      email: cleanEmail,
      password_hash
    });

    const userIdStr = newUser._id.toString();

    // Generate JWT
    const token = jwt.sign(
      { id: userIdStr, username: cleanUsername, email: cleanEmail },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      success: true,
      token,
      user: { id: userIdStr, username: cleanUsername, email: cleanEmail }
    });
  } catch (error) {
    console.error('Signup error:', error);
    res.status(500).json({ error: 'Server error during signup. Please try again.' });
  }
});

// Login
app.post('/api/auth/login', async (req, res) => {
  const { identifier, password } = req.body || {};

  // 1. Validate required fields (400)
  if (!identifier || typeof identifier !== 'string' || !identifier.trim() ||
      !password || typeof password !== 'string' || !password.trim()) {
    return res.status(400).json({ error: 'Username/Email and password are required' });
  }

  try {
    const cleanId = String(identifier).trim();
    const cleanPassword = String(password);

    // 2. Verify user exists
    const user = await User.findOne({
      $or: [
        { username: new RegExp(`^${escapeRegex(cleanId)}$`, 'i') },
        { email: cleanId.toLowerCase() }
      ]
    }).lean();

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // 3. Ensure stored password exists before compare
    const storedHash = user.password_hash || user.password;
    if (!storedHash || typeof storedHash !== 'string') {
      return res.status(401).json({ error: 'Invalid password' });
    }

    // 4. Compare password with bcrypt (defensively passed non-undefined strings)
    const isValidPassword = await bcrypt.compare(cleanPassword, storedHash);
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid password' });
    }

    const userIdStr = user._id.toString();

    // Generate JWT token
    const token = jwt.sign(
      { id: userIdStr, username: user.username || cleanId, email: user.email || cleanId },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      token,
      user: { id: userIdStr, username: user.username || cleanId, email: user.email || cleanId, created_at: user.created_at || user.createdAt }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Server error during login. Please try again.' });
  }
});

// Get Logged In User Profile
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password_hash').lean();
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ id: user._id.toString(), username: user.username, email: user.email, created_at: user.created_at });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------------------------
// DATA API ENDPOINTS (PROTECTED & USER-SCOPED)
// ---------------------------------------------------------------------------

// Trigger or status of Data Sync (Public/Admin)
app.get('/api/sync', async (req, res) => {
  try {
    await seedDatabaseIfNeeded();
    res.json({ success: true, message: 'Database initialized and synced.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Registered Users Count for Public Community Stats
app.get('/api/stats/users', async (req, res) => {
  try {
    const totalUsers = await User.countDocuments({
      email: { $not: /@example\.com$/i },
      username: { $not: /^user_/i }
    });
    res.json({ totalUsers });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Tab Statistics Endpoint (Protected & User-scoped)
app.get('/api/stats', authenticateToken, async (req, res) => {
  try {
    const { neetcode, striver, common, onlyNeetcode, onlyStriver } = await getProcessedDatasets(req.user.id);

    const counts = {
      neetcode: { total: neetcode.length, completed: neetcode.filter(p => p.completed).length },
      common: { total: common.length, completed: common.filter(p => p.completed).length },
      striver: { total: striver.length, completed: striver.filter(p => p.completed).length },
      onlyNeetcode: { total: onlyNeetcode.length, completed: onlyNeetcode.filter(p => p.completed).length },
      onlyStriver: { total: onlyStriver.length, completed: onlyStriver.filter(p => p.completed).length }
    };

    res.json(counts);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get Problem Datasets (Protected & User-scoped)
app.get('/api/problems', authenticateToken, async (req, res) => {
  try {
    const { tab } = req.query;
    const datasets = await getProcessedDatasets(req.user.id);

    if (tab === 'neetcode') return res.json(datasets.neetcode);
    if (tab === 'striver') return res.json(datasets.striver);
    if (tab === 'common') return res.json(datasets.common);
    if (tab === 'only-neetcode') return res.json(datasets.onlyNeetcode);
    if (tab === 'only-striver') return res.json(datasets.onlyStriver);

    res.json(datasets);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get User Progress (Protected & User-scoped)
app.get('/api/progress', authenticateToken, async (req, res) => {
  try {
    const rows = await UserProgress.find({ user_id: req.user.id, completed: true }).lean();
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Toggle Completion Status (Protected & User-scoped)
app.post('/api/progress/toggle', authenticateToken, async (req, res) => {
  const { problem_url, completed } = req.body;
  if (!problem_url) {
    return res.status(400).json({ error: 'problem_url is required' });
  }

  const userId = req.user.id;
  const normUrl = normalizeUrl(problem_url);
  const isCompleted = Boolean(completed);

  try {
    if (isCompleted) {
      await UserProgress.findOneAndUpdate(
        { user_id: userId, problem_url: normUrl },
        { completed: true, completed_at: new Date() },
        { upsert: true, new: true }
      );
    } else {
      await UserProgress.deleteOne({ user_id: userId, problem_url: normUrl });
    }
    res.json({ success: true, problem_url: normUrl, completed: isCompleted });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Reset User Progress (Protected & User-scoped)
app.post('/api/progress/reset', authenticateToken, async (req, res) => {
  try {
    await UserProgress.deleteMany({ user_id: req.user.id });
    res.json({ success: true, message: 'Your progress reset successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Health Check
app.get('/api/wakeup', (req, res) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    message: 'DSA Sheet Hub Server is running'
  });
});

// Fallback to index.html for SPA router
app.get('*', (req, res) => {
  const indexPath = path.join(__dirname, '../frontend/dist/index.html');
  res.sendFile(indexPath, (err) => {
    if (err) {
      res.sendFile(path.join(__dirname, '../frontend/index.html'));
    }
  });
});

// Initialization and Server Start
async function startServer() {
  await connectDB();
  await seedDatabaseIfNeeded();

  app.listen(PORT, () => {
    console.log(`DSA Sheet Hub backend running on http://localhost:${PORT}`);
  });
}

startServer();
