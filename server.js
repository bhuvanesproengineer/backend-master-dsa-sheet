import express from 'express';
import cors from 'cors';
import sqlite3 from 'sqlite3';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// Serve React frontend static files
app.use(express.static(path.join(__dirname, '../frontend')));

// Initialize SQLite DB
const dbPath = path.join(__dirname, 'database.db');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Error opening database', err.message);
  } else {
    console.log('Connected to the SQLite database.');
    db.run(`
      CREATE TABLE IF NOT EXISTS solved_problems (
        problem_id INTEGER PRIMARY KEY,
        solved_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `, (err) => {
      if (err) {
        console.error('Error creating solved_problems table', err.message);
      } else {
        console.log('solved_problems table ready.');
      }
    });
  }
});

// Helpers for async database queries
const runQuery = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
};

const allQuery = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

// API: Get all solved problem IDs
app.get('/api/solved', async (req, res) => {
  try {
    const rows = await allQuery('SELECT problem_id FROM solved_problems');
    const ids = rows.map(r => r.problem_id);
    res.json(ids);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Mark a problem as solved
app.post('/api/solved', async (req, res) => {
  const { id } = req.body;
  if (id === undefined || id === null) {
    return res.status(400).json({ error: 'Problem id is required' });
  }

  try {
    // INSERT OR IGNORE avoids errors if duplicate posts occur
    await runQuery('INSERT OR IGNORE INTO solved_problems (problem_id) VALUES (?)', [id]);
    res.status(201).json({ success: true, id });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Unmark a problem as solved
app.delete('/api/solved/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await runQuery('DELETE FROM solved_problems WHERE problem_id = ?', [id]);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Problem ID was not marked as solved' });
    }
    res.json({ success: true, id: parseInt(id) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Reset progress (clear all solved problems)
app.post('/api/solved/reset', async (req, res) => {
  try {
    await runQuery('DELETE FROM solved_problems');
    res.json({ success: true, message: 'All progress reset' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// API: Wakeup endpoint for uptime monitoring
app.get('/api/wakeup', (req, res) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    message: 'Server is awake and active'
  });
});

// Fallback to index.html for React SPA router (if any)
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

// Start Server
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
