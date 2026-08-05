import { StriverProblem, NeetCodeProblem } from './db.js';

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
  const striverCount = await StriverProblem.countDocuments();
  const neetcodeCount = await NeetCodeProblem.countDocuments();

  if (striverCount > 0 && neetcodeCount > 0) {
    console.log(`Database already seeded (${striverCount} Striver, ${neetcodeCount} NeetCode). Skipping API seed.`);
    return;
  }

  console.log('Seeding MongoDB database from external APIs...');

  try {
    // 1. Seed Striver Problems
    if (striverCount === 0) {
      console.log('Fetching Striver dataset...');
      const response = await fetch(STRIVER_API_URL);
      if (!response.ok) throw new Error(`Failed to fetch Striver API: ${response.statusText}`);
      const striverData = await response.json();

      const striverDocs = [];
      let striverInsertedCount = 0;

      for (const stepObj of striverData) {
        const step_no = stepObj.step_no;
        const step_title = stepObj.step_title;

        for (const subStepObj of (stepObj.sub_steps || [])) {
          const sub_step_no = subStepObj.sub_step_no;
          const sub_step_title = subStepObj.sub_step_title;

          for (const topicObj of (subStepObj.topics || [])) {
            striverInsertedCount++;
            const id = topicObj.id || `striver_${striverInsertedCount}`;
            const question_title = topicObj.question_title || 'Untitled';
            const difficulty = normalizeDifficulty(topicObj.difficulty);
            const lc_link = topicObj.lc_link || null;
            const yt_link = topicObj.yt_link || null;
            const editorial_link = topicObj.editorial_link || null;
            const plus_link = topicObj.plus_link || null;
            const company_tags = topicObj.company_tags || null;
            const topic = topicObj.ques_topic || null;

            striverDocs.push({
              id,
              question_title,
              difficulty,
              lc_link,
              yt_link,
              editorial_link,
              plus_link,
              company_tags,
              topic,
              step: step_no,
              substep: sub_step_no,
              step_title,
              sub_step_title
            });
          }
        }
      }

      if (striverDocs.length > 0) {
        await StriverProblem.insertMany(striverDocs, { ordered: false });
        console.log(`Successfully seeded ${striverDocs.length} Striver problems into MongoDB.`);
      }
    }

    // 2. Seed NeetCode Problems
    if (neetcodeCount === 0) {
      console.log('Fetching NeetCode dataset...');
      const response = await fetch(NEETCODE_API_URL);
      if (!response.ok) throw new Error(`Failed to fetch NeetCode API: ${response.statusText}`);
      const neetcodeData = await response.json();
      const problemsArray = neetcodeData.problems || neetcodeData;

      const neetcodeDocs = [];
      let index = 1;

      for (const item of problemsArray) {
        neetcodeDocs.push({
          id: index++,
          name: item.name,
          difficulty: normalizeDifficulty(item.difficulty),
          category: item.category || 'Uncategorized',
          slug: item.slug || '',
          leetcode_url: item.leetcode_url || '',
          neetcode_url: item.neetcode_url || ''
        });
      }

      if (neetcodeDocs.length > 0) {
        await NeetCodeProblem.insertMany(neetcodeDocs, { ordered: false });
        console.log(`Successfully seeded ${neetcodeDocs.length} NeetCode problems into MongoDB.`);
      }
    }

  } catch (error) {
    console.error('Error during MongoDB database seeding:', error);
    throw error;
  }
}
