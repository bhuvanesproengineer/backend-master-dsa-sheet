import express from 'express';
import cors from 'cors';
import { fileURLToPath } from 'url';
import path from 'path';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { db, initDatabase, allQuery, runQuery, getQuery } from './db.js';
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
  const striverRows = await allQuery('SELECT * FROM StriverProblems');
  const neetcodeRows = await allQuery('SELECT * FROM NeetCodeProblems');
  const progressRows = userId
    ? await allQuery('SELECT problem_url, completed FROM UserProgress WHERE user_id = ? AND completed = 1', [userId])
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

// Signup
app.post('/api/auth/signup', async (req, res) => {
  const { username, email, password, confirmPassword } = req.body;

  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Username, email, and password are required' });
  }

  if (password !== confirmPassword) {
    return res.status(400).json({ error: 'Passwords do not match' });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long' });
  }

  try {
    // Check if username or email already exists
    const existingUser = await getQuery(
      'SELECT id, username, email FROM Users WHERE username = ? OR email = ?',
      [username.trim(), email.trim().toLowerCase()]
    );

    if (existingUser) {
      if (existingUser.username.toLowerCase() === username.trim().toLowerCase()) {
        return res.status(400).json({ error: 'Username is already taken' });
      }
      return res.status(400).json({ error: 'Email is already registered' });
    }

    // Hash password
    const password_hash = await bcrypt.hash(password, 10);

    // Insert user into DB
    const result = await runQuery(
      'INSERT INTO Users (username, email, password_hash) VALUES (?, ?, ?)',
      [username.trim(), email.trim().toLowerCase(), password_hash]
    );

    const userId = result.lastID;

    // Generate JWT
    const token = jwt.sign(
      { id: userId, username: username.trim(), email: email.trim().toLowerCase() },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      success: true,
      token,
      user: { id: userId, username: username.trim(), email: email.trim().toLowerCase() }
    });
  } catch (error) {
    console.error('Signup error:', error);
    res.status(500).json({ error: 'Server error during signup. Please try again.' });
  }
});

// Login
app.post('/api/auth/login', async (req, res) => {
  const { identifier, password } = req.body;

  if (!identifier || !password) {
    return res.status(400).json({ error: 'Username/Email and password are required' });
  }

  try {
    const cleanId = identifier.trim();
    const user = await getQuery(
      'SELECT * FROM Users WHERE username = ? OR email = ?',
      [cleanId, cleanId.toLowerCase()]
    );

    if (!user) {
      return res.status(401).json({ error: 'Invalid username/email or password' });
    }

    const isValidPassword = await bcrypt.compare(password, user.password_hash);
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid username/email or password' });
    }

    // Generate JWT
    const token = jwt.sign(
      { id: user.id, username: user.username, email: user.email },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      token,
      user: { id: user.id, username: user.username, email: user.email, created_at: user.created_at }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Server error during login. Please try again.' });
  }
});

// Get Logged In User Profile
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const user = await getQuery('SELECT id, username, email, created_at FROM Users WHERE id = ?', [req.user.id]);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(user);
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
    const row = await getQuery("SELECT COUNT(*) AS totalUsers FROM Users WHERE email NOT LIKE '%@example.com' AND username NOT LIKE 'user_%'");
    res.json({ totalUsers: row ? row.totalUsers : 0 });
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
    const rows = await allQuery(
      'SELECT problem_url, completed FROM UserProgress WHERE user_id = ? AND completed = 1',
      [req.user.id]
    );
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
  const isCompleted = completed ? 1 : 0;

  try {
    if (isCompleted) {
      await runQuery(
        `INSERT INTO UserProgress (user_id, problem_url, completed)
         VALUES (?, ?, 1)
         ON CONFLICT(user_id, problem_url) DO UPDATE SET completed = 1, completed_at = CURRENT_TIMESTAMP`,
        [userId, normUrl]
      );
    } else {
      await runQuery(
        `UPDATE UserProgress SET completed = 0 WHERE user_id = ? AND problem_url = ?`,
        [userId, normUrl]
      );
    }
    res.json({ success: true, problem_url: normUrl, completed: Boolean(isCompleted) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Reset User Progress (Protected & User-scoped)
app.post('/api/progress/reset', authenticateToken, async (req, res) => {
  try {
    await runQuery('DELETE FROM UserProgress WHERE user_id = ?', [req.user.id]);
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
  await initDatabase();
  await seedDatabaseIfNeeded();

  app.listen(PORT, () => {
    console.log(`DSA Sheet Hub backend running on http://localhost:${PORT}`);
  });
}

startServer();
