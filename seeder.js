import { allQuery, getQuery, runQuery } from './db.js';

const STRIVER_API_URL = 'https://raw.githubusercontent.com/hitarth-gg/CP/main/striver-a2z.json';
const NEETCODE_API_URL = 'https://raw.githubusercontent.com/ascherj/neetcode-250-guide/main/neetcode_250_complete.json';

function normalizeDifficulty(diff) {
  if (diff === 0 || diff === '0' || String(diff).toLowerCase() === 'easy') return 'Easy';
  if (diff === 1 || diff === '1' || String(diff).toLowerCase() === 'medium') return 'Medium';
  if (diff === 2 || diff === '2' || String(diff).toLowerCase() === 'hard') return 'Hard';
  return String(diff) || 'Medium';
}

export function normalizeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  let cleaned = url.trim().toLowerCase();
  // Strip trailing slash
  if (cleaned.endsWith('/')) {
    cleaned = cleaned.slice(0, -1);
  }
  // Ensure standard https protocol
  cleaned = cleaned.replace(/^http:\/\//, 'https://');
  return cleaned;
}

export async function seedDatabaseIfNeeded() {
  const striverCount = await getQuery('SELECT COUNT(*) as count FROM StriverProblems');
  const neetcodeCount = await getQuery('SELECT COUNT(*) as count FROM NeetCodeProblems');

  if (striverCount.count > 0 && neetcodeCount.count > 0) {
    console.log(`Database already seeded (${striverCount.count} Striver, ${neetcodeCount.count} NeetCode). Skipping API seed.`);
    return;
  }

  console.log('Seeding database from external APIs...');

  try {
    // 1. Seed Striver Problems
    if (striverCount.count === 0) {
      console.log('Fetching Striver dataset...');
      const response = await fetch(STRIVER_API_URL);
      if (!response.ok) throw new Error(`Failed to fetch Striver API: ${response.statusText}`);
      const striverData = await response.json();

      await runQuery('BEGIN TRANSACTION');
      let striverInserted = 0;

      for (const stepObj of striverData) {
        const step_no = stepObj.step_no;
        const step_title = stepObj.step_title;

        for (const subStepObj of (stepObj.sub_steps || [])) {
          const sub_step_no = subStepObj.sub_step_no;
          const sub_step_title = subStepObj.sub_step_title;

          for (const topicObj of (subStepObj.topics || [])) {
            const id = topicObj.id || `striver_${striverInserted + 1}`;
            const question_title = topicObj.question_title || 'Untitled';
            const difficulty = normalizeDifficulty(topicObj.difficulty);
            const lc_link = topicObj.lc_link || null;
            const yt_link = topicObj.yt_link || null;
            const editorial_link = topicObj.editorial_link || null;
            const plus_link = topicObj.plus_link || null;
            const company_tags = typeof topicObj.company_tags === 'object' ? JSON.stringify(topicObj.company_tags) : (topicObj.company_tags || null);
            const topic = typeof topicObj.ques_topic === 'object' ? JSON.stringify(topicObj.ques_topic) : (topicObj.ques_topic || null);

            await runQuery(
              `INSERT OR IGNORE INTO StriverProblems (
                id, question_title, difficulty, lc_link, yt_link, editorial_link, plus_link,
                company_tags, topic, step, substep, step_title, sub_step_title
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                id, question_title, difficulty, lc_link, yt_link, editorial_link, plus_link,
                company_tags, topic, step_no, sub_step_no, step_title, sub_step_title
              ]
            );
            striverInserted++;
          }
        }
      }
      await runQuery('COMMIT');
      console.log(`Successfully seeded ${striverInserted} Striver problems into SQLite.`);
    }

    // 2. Seed NeetCode Problems
    if (neetcodeCount.count === 0) {
      console.log('Fetching NeetCode dataset...');
      const response = await fetch(NEETCODE_API_URL);
      if (!response.ok) throw new Error(`Failed to fetch NeetCode API: ${response.statusText}`);
      const neetcodeData = await response.json();
      const problemsArray = neetcodeData.problems || neetcodeData;

      await runQuery('BEGIN TRANSACTION');
      let neetcodeInserted = 0;

      for (const item of problemsArray) {
        await runQuery(
          `INSERT OR IGNORE INTO NeetCodeProblems (
            name, difficulty, category, slug, leetcode_url, neetcode_url
          ) VALUES (?, ?, ?, ?, ?, ?)`,
          [
            item.name,
            normalizeDifficulty(item.difficulty),
            item.category || 'Uncategorized',
            item.slug || '',
            item.leetcode_url || '',
            item.neetcode_url || ''
          ]
        );
        neetcodeInserted++;
      }
      await runQuery('COMMIT');
      console.log(`Successfully seeded ${neetcodeInserted} NeetCode problems into SQLite.`);
    }

  } catch (error) {
    console.error('Error during database seeding:', error);
    try { await runQuery('ROLLBACK'); } catch (_) {}
    throw error;
  }
}
