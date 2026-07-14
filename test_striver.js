import sqlite3 from 'sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname, 'database.db');

const db = new sqlite3.Database(dbPath);

db.all('SELECT id, question_title, lc_link, post_link, plus_link FROM StriverProblems WHERE lc_link IS NULL OR lc_link = "" LIMIT 20', (err, rows) => {
  if (err) {
    console.error(err);
  } else {
    console.log('Striver problems with NULL or empty lc_link:');
    console.log(rows);
  }

  db.all('SELECT COUNT(*) as countFromDb, SUM(CASE WHEN lc_link IS NOT NULL AND lc_link != "" THEN 1 ELSE 0 END) as withLcLink FROM StriverProblems', (err2, res) => {
    console.log('Stats:', res);
    db.close();
  });
});
