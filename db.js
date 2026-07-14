import sqlite3 from 'sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = path.join(__dirname, 'database.db');

export const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Error opening database', err.message);
  } else {
    console.log('Connected to SQLite database at:', dbPath);
  }
});

// Utility functions for async query execution
export const runQuery = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
};

export const allQuery = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

export const getQuery = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

export async function initDatabase() {
  await runQuery(`
    CREATE TABLE IF NOT EXISTS StriverProblems (
      id TEXT PRIMARY KEY,
      question_title TEXT,
      difficulty TEXT,
      lc_link TEXT,
      yt_link TEXT,
      editorial_link TEXT,
      plus_link TEXT,
      company_tags TEXT,
      topic TEXT,
      step INTEGER,
      substep INTEGER,
      step_title TEXT,
      sub_step_title TEXT
    );
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS NeetCodeProblems (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      difficulty TEXT,
      category TEXT,
      slug TEXT,
      leetcode_url TEXT,
      neetcode_url TEXT
    );
  `);

  await runQuery(`
    CREATE TABLE IF NOT EXISTS Users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Migration check: Ensure UserProgress has user_id column
  try {
    const tableInfo = await allQuery('PRAGMA table_info(UserProgress)');
    const hasUserId = tableInfo.some(col => col.name === 'user_id');
    if (tableInfo.length > 0 && !hasUserId) {
      console.log('Migrating UserProgress table to include user_id...');
      await runQuery('DROP TABLE UserProgress');
    }
  } catch (e) {
    // Table might not exist yet
  }

  await runQuery(`
    CREATE TABLE IF NOT EXISTS UserProgress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      problem_url TEXT NOT NULL,
      completed INTEGER DEFAULT 1,
      completed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, problem_url),
      FOREIGN KEY(user_id) REFERENCES Users(id) ON DELETE CASCADE
    );
  `);

  console.log('Database tables initialized (StriverProblems, NeetCodeProblems, Users, UserProgress).');
}
