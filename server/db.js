import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { CANDIDATE_PROFILE, INITIAL_JOBS } from '../src/data/jobsData.js';
import { encryptText, decryptText } from './crypto.js';

const tursoUrl = process.env.TURSO_DATABASE_URL;
const tursoToken = process.env.TURSO_AUTH_TOKEN;

let dbUrl = tursoUrl;
if (!dbUrl) {
  const dataDir = process.env.VERCEL ? '/tmp' : path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  dbUrl = `file:${path.join(dataDir, 'job_hunt.db').replace(/\\/g, '/')}`;
}

export const client = createClient({
  url: dbUrl,
  authToken: tursoToken || undefined,
});

export async function dbGet(sql, args = []) {
  const res = await client.execute({ sql, args });
  return res.rows[0] || null;
}

export async function dbAll(sql, args = []) {
  const res = await client.execute({ sql, args });
  return res.rows;
}

export async function dbRun(sql, args = []) {
  const res = await client.execute({ sql, args });
  return {
    lastInsertRowid: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : null,
    rowsAffected: res.rowsAffected || 0,
  };
}

let initPromise = null;

export function initDatabase() {
  if (!initPromise) {
    initPromise = (async () => {
      await client.executeMultiple(`
        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          source_job_id TEXT,
          dedup_key TEXT UNIQUE,
          date_found TEXT NOT NULL,
          posting_date TEXT NOT NULL DEFAULT 'Not listed',
          source TEXT NOT NULL,
          company TEXT NOT NULL,
          role TEXT NOT NULL,
          location TEXT NOT NULL,
          work_arrangement TEXT NOT NULL DEFAULT 'Unknown',
          location_type TEXT NOT NULL DEFAULT 'unclear',
          original_url TEXT NOT NULL,
          final_url TEXT,
          http_status INTEGER,
          validation_state TEXT NOT NULL DEFAULT 'Not checked',
          validation_reason TEXT,
          last_checked_at TEXT,
          description_excerpt TEXT,
          match_score INTEGER NOT NULL DEFAULT 0,
          score_breakdown_json TEXT,
          match_evidence_json TEXT,
          key_requirements_json TEXT,
          resume_gaps TEXT,
          main_fit TEXT,
          status TEXT NOT NULL DEFAULT 'New',
          applied_at TEXT,
          notes TEXT DEFAULT '',
          reason_excluded TEXT DEFAULT '',
          draft_json TEXT,
          channel TEXT NOT NULL DEFAULT 'standard',
          twitter_handle TEXT,
          tweet_url TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS validation_audit (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          job_id TEXT NOT NULL,
          checked_at TEXT NOT NULL,
          previous_state TEXT,
          new_state TEXT NOT NULL,
          http_status INTEGER,
          final_url TEXT,
          reason TEXT,
          FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS sources_stats (
          source_name TEXT PRIMARY KEY,
          domain TEXT NOT NULL,
          last_success_at TEXT,
          last_failure_at TEXT,
          last_failure_reason TEXT,
          rate_limit_ms INTEGER NOT NULL DEFAULT 1500
        );

        CREATE TABLE IF NOT EXISTS refresh_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          started_at TEXT NOT NULL,
          completed_at TEXT,
          trigger_type TEXT NOT NULL,
          status TEXT NOT NULL,
          jobs_found INTEGER NOT NULL DEFAULT 0,
          jobs_updated INTEGER NOT NULL DEFAULT 0,
          jobs_deduplicated INTEGER NOT NULL DEFAULT 0,
          jobs_closed INTEGER NOT NULL DEFAULT 0,
          jobs_unverifiable INTEGER NOT NULL DEFAULT 0,
          error_message TEXT
        );

        CREATE TABLE IF NOT EXISTS profile (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          profile_json TEXT NOT NULL,
          resume_filename TEXT,
          resume_mime TEXT,
          resume_processed_at TEXT,
          resume_source TEXT NOT NULL DEFAULT 'supplied',
          onboarding_completed INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          schedule_time TEXT NOT NULL DEFAULT '08:00',
          timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
          enabled INTEGER NOT NULL DEFAULT 1,
          last_scheduled_date TEXT
        );

        CREATE TABLE IF NOT EXISTS twitter_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          handles_json TEXT NOT NULL,
          search_query TEXT NOT NULL,
          x_bearer_token TEXT,
          last_scraped_at TEXT,
          last_scrape_status TEXT,
          last_scrape_note TEXT
        );

        CREATE TABLE IF NOT EXISTS user_profiles (
          session_id TEXT PRIMARY KEY,
          profile_json TEXT NOT NULL,
          resume_filename TEXT,
          resume_mime TEXT,
          resume_processed_at TEXT,
          resume_source TEXT NOT NULL DEFAULT 'none',
          onboarding_completed INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_job_state (
          session_id TEXT NOT NULL,
          job_id TEXT NOT NULL,
          status TEXT,
          applied_at TEXT,
          notes TEXT,
          reason_excluded TEXT,
          draft_json TEXT,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (session_id, job_id)
        );
      `);

      // Safe migrations
      const cols = (await dbAll('PRAGMA table_info(jobs)')).map((c) => c.name);
      if (!cols.includes('channel')) {
        await dbRun("ALTER TABLE jobs ADD COLUMN channel TEXT NOT NULL DEFAULT 'standard'");
      }
      if (!cols.includes('twitter_handle')) {
        await dbRun('ALTER TABLE jobs ADD COLUMN twitter_handle TEXT');
      }
      if (!cols.includes('tweet_url')) {
        await dbRun('ALTER TABLE jobs ADD COLUMN tweet_url TEXT');
      }

      const profCols = (await dbAll('PRAGMA table_info(profile)')).map((c) => c.name);
      if (!profCols.includes('onboarding_completed')) {
        await dbRun('ALTER TABLE profile ADD COLUMN onboarding_completed INTEGER NOT NULL DEFAULT 1');
      }

      await seedInitialData();
    })();
  }
  return initPromise;
}

export function normalizeUrlForDedup(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const trackingParams = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref', 'fbclid', 'gclid', 'trk'];
    for (const p of trackingParams) u.searchParams.delete(p);
    u.hash = '';
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin.toLowerCase()}${pathname}${u.search}`;
  } catch {
    return String(rawUrl || '').trim().toLowerCase();
  }
}

export function extractSourceJobId(rawUrl) {
  const str = String(rawUrl || '');
  const patterns = [
    /JR\d{5,}/i,
    /-(\d{6,10})(?:[/?#]|$)/,
    /\/jobs\/view\/(\d+)/i,
    /\/job\/[^/]+\/([^/?#]+)/i,
  ];
  for (const re of patterns) {
    const m = str.match(re);
    if (m) return m[1] || m[0];
  }
  return null;
}

export function computeDedupKey(source, rawUrl, company, role) {
  const sourceId = extractSourceJobId(rawUrl);
  if (sourceId) return `${String(source || '').toLowerCase()}:${sourceId.toLowerCase()}`;
  const norm = normalizeUrlForDedup(rawUrl);
  try {
    const u = new URL(norm);
    const hasSpecificPath = u.pathname !== '/' && u.pathname.length > 1;
    if (hasSpecificPath) {
      return `url:${norm}`;
    }
  } catch {
    // fall through
  }
  return `ct:${String(company || '').trim().toLowerCase()}|${String(role || '').trim().toLowerCase()}`;
}

function mapLegacyStatus(oldStatus) {
  switch (oldStatus) {
    case 'shortlisted':
      return 'Ready to apply';
    case 'near match':
      return 'Needs review';
    case 'applied':
      return 'Applied';
    case 'skipped':
      return 'Excluded';
    default:
      return 'New';
  }
}

function inferWorkArrangement(location) {
  const l = String(location || '').toLowerCase();
  if (l.includes('remote') || l.includes('work from home')) return 'Remote';
  if (l.includes('hybrid')) return 'Hybrid';
  if (l.includes('on-site') || l.includes('onsite') || l.includes('in-office')) return 'On-site';
  return 'Unknown';
}

async function seedInitialData() {
  const now = new Date().toISOString();

  const existingProfile = await dbGet('SELECT id FROM profile WHERE id = 1');
  if (!existingProfile) {
    const defaultProfile = {
      ...CANDIDATE_PROFILE,
      targetRoles: [
        'Frontend Developer Intern',
        'React.js / Next.js Developer Intern',
        'Full-Stack Developer Intern',
        'Software Development Engineer Intern',
        'AI/ML Intern',
        'Recommender Systems Intern',
      ],
    };
    const onboardingDefault = process.env.VERCEL ? 0 : 1;
    await dbRun(
      `INSERT INTO profile (id, profile_json, resume_filename, resume_mime, resume_processed_at, resume_source, onboarding_completed)
       VALUES (1, ?, ?, ?, ?, ?, ?)`,
      [encryptText(JSON.stringify(defaultProfile)), 'Supplied Resume Profile', 'text/plain', now, 'supplied', onboardingDefault]
    );
  }

  const existingSettings = await dbGet('SELECT id FROM settings WHERE id = 1');
  if (!existingSettings) {
    await dbRun(
      `INSERT INTO settings (id, schedule_time, timezone, enabled, last_scheduled_date)
       VALUES (1, '08:00', 'Asia/Kolkata', 1, NULL)`
    );
  }

  const existingTwitter = await dbGet('SELECT id FROM twitter_config WHERE id = 1');
  if (!existingTwitter) {
    const defaultHandles = ['Jobfound5', 'nitesh_singh5', 'FetchJobs_in', 'WeWorkRemotely', 'lazee_dev', 'RemoteOK'];
    const defaultQuery =
      '("hiring" OR "intern" OR "internship") ("remote" OR "work from home") (react OR frontend OR "full stack" OR software OR python OR "machine learning") -is:retweet';
    await dbRun(
      `INSERT INTO twitter_config (id, handles_json, search_query, x_bearer_token) VALUES (1, ?, ?, NULL)`,
      [JSON.stringify(defaultHandles), defaultQuery]
    );
  }

  const countRow = await dbGet('SELECT COUNT(*) AS cnt FROM jobs');
  if (Number(countRow?.cnt || 0) === 0) {
    for (const j of INITIAL_JOBS) {
      const sourceJobId = extractSourceJobId(j.jobLink);
      const dedupKey = computeDedupKey(j.source, j.jobLink, j.company, j.role);
      const status = mapLegacyStatus(j.status);
      const postingDate = j.postingDate && j.postingDate !== 'Unknown' ? j.postingDate : 'Unknown';
      const arrangement = inferWorkArrangement(j.location);

      await dbRun(
        `INSERT OR IGNORE INTO jobs (
          id, source_job_id, dedup_key, date_found, posting_date, source, company, role,
          location, work_arrangement, location_type, original_url, final_url, http_status,
          validation_state, validation_reason, last_checked_at, description_excerpt,
          match_score, score_breakdown_json, match_evidence_json, key_requirements_json,
          resume_gaps, main_fit, status, applied_at, notes, reason_excluded, draft_json,
          channel, twitter_handle, tweet_url, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'standard', NULL, NULL, ?, ?)`,
        [
          j.id,
          sourceJobId,
          dedupKey,
          j.dateFound,
          postingDate,
          j.source,
          j.company,
          j.role,
          j.location,
          arrangement,
          j.locationType,
          j.jobLink,
          j.jobLink,
          null,
          'Not checked',
          'Imported from initial tracker; live link validation not run yet.',
          null,
          null,
          j.matchScore,
          j.scoreBreakdown ? JSON.stringify(j.scoreBreakdown) : null,
          null,
          JSON.stringify(j.keyRequirements || []),
          j.resumeGaps || '',
          j.mainFit || '',
          status,
          null,
          '',
          j.reasonSkipped || '',
          j.draft ? JSON.stringify(j.draft) : null,
          now,
          now,
        ]
      );
    }
  }

  const defaultSources = [
    { name: 'Unstop', domain: 'unstop.com', rate: 1500 },
    { name: 'Uniphore Careers (Workday)', domain: 'uniphore.wd503.myworkdayjobs.com', rate: 2000 },
    { name: 'Flam Careers', domain: 'flamapp.ai', rate: 1500 },
    { name: 'Naukri', domain: 'naukri.com', rate: 2500 },
    { name: 'Workable', domain: 'apply.workable.com', rate: 1500 },
    { name: 'Rubrik Careers', domain: 'rubrik.com', rate: 1500 },
    { name: 'Stripe Careers', domain: 'stripe.com', rate: 1500 },
    { name: 'Greenhouse', domain: 'boards.greenhouse.io', rate: 1500 },
    { name: 'Ashby', domain: 'jobs.ashbyhq.com', rate: 1500 },
    { name: 'Wellfound', domain: 'wellfound.com', rate: 2500 },
  ];

  for (const s of defaultSources) {
    await dbRun(
      `INSERT OR IGNORE INTO sources_stats (source_name, domain, rate_limit_ms) VALUES (?, ?, ?)`,
      [s.name, s.domain, s.rate]
    );
  }
}

export async function getStoredProfile() {
  const row = await dbGet('SELECT * FROM profile WHERE id = 1');
  if (!row) return { profile: {}, resumeFilename: null, resumeMime: null, resumeProcessedAt: null, resumeSource: 'cleared' };
  const raw = decryptText(row.profile_json);
  return {
    profile: raw ? JSON.parse(raw) : {},
    resumeFilename: row.resume_filename,
    resumeMime: row.resume_mime,
    resumeProcessedAt: row.resume_processed_at,
    resumeSource: row.resume_source,
    onboardingCompleted: Boolean(row.onboarding_completed),
  };
}

export async function saveStoredProfile(profile, { filename = null, mime = null, source = 'manual' } = {}) {
  const now = new Date().toISOString();
  await dbRun(
    `UPDATE profile SET
      profile_json = ?,
      resume_filename = COALESCE(?, resume_filename),
      resume_mime = COALESCE(?, resume_mime),
      resume_processed_at = ?,
      resume_source = ?,
      onboarding_completed = 1
    WHERE id = 1`,
    [encryptText(JSON.stringify(profile)), filename, mime, now, source]
  );
  return now;
}

export async function markOnboardingCompleted() {
  await dbRun('UPDATE profile SET onboarding_completed = 1 WHERE id = 1');
}

export function createEmptyProfile() {
  return {
    name: '',
    degree: '',
    university: '',
    graduation: '',
    cgpa: '',
    currentLocation: '',
    preferredLocations: ['Remote (India)', 'Bengaluru'],
    email: '',
    phone: '',
    linkedin: '',
    github: '',
    experience: [],
    projects: [],
    skills: {},
    targetRoles: [],
  };
}

export async function getSessionProfile(sessionId) {
  if (!sessionId) return getStoredProfile();
  const row = await dbGet('SELECT * FROM user_profiles WHERE session_id = ?', [sessionId]);
  if (!row) {
    return {
      profile: createEmptyProfile(),
      resumeFilename: null,
      resumeMime: null,
      resumeProcessedAt: null,
      resumeSource: 'none',
      onboardingCompleted: false,
    };
  }
  const raw = decryptText(row.profile_json);
  return {
    profile: raw ? JSON.parse(raw) : createEmptyProfile(),
    resumeFilename: row.resume_filename,
    resumeMime: row.resume_mime,
    resumeProcessedAt: row.resume_processed_at,
    resumeSource: row.resume_source,
    onboardingCompleted: Boolean(row.onboarding_completed),
  };
}

export async function saveSessionProfile(sessionId, profile, { filename = null, mime = null, source = 'manual' } = {}) {
  const now = new Date().toISOString();
  const existing = await dbGet('SELECT resume_filename, resume_mime FROM user_profiles WHERE session_id = ?', [sessionId]);
  await dbRun(
    `INSERT INTO user_profiles (session_id, profile_json, resume_filename, resume_mime, resume_processed_at, resume_source, onboarding_completed, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       profile_json = excluded.profile_json,
       resume_filename = COALESCE(excluded.resume_filename, user_profiles.resume_filename),
       resume_mime = COALESCE(excluded.resume_mime, user_profiles.resume_mime),
       resume_processed_at = excluded.resume_processed_at,
       resume_source = excluded.resume_source,
       onboarding_completed = 1,
       updated_at = excluded.updated_at`,
    [
      sessionId,
      encryptText(JSON.stringify(profile)),
      filename ?? existing?.resume_filename ?? null,
      mime ?? existing?.resume_mime ?? null,
      now,
      source,
      now,
    ]
  );
  return now;
}

export async function markSessionOnboardingCompleted(sessionId) {
  const now = new Date().toISOString();
  const existing = await dbGet('SELECT session_id FROM user_profiles WHERE session_id = ?', [sessionId]);
  if (!existing) {
    await dbRun(
      `INSERT INTO user_profiles (session_id, profile_json, resume_source, onboarding_completed, updated_at)
       VALUES (?, ?, 'skipped', 1, ?)`,
      [sessionId, encryptText(JSON.stringify(createEmptyProfile())), now]
    );
  } else {
    await dbRun('UPDATE user_profiles SET onboarding_completed = 1, updated_at = ? WHERE session_id = ?', [now, sessionId]);
  }
}

export async function clearSessionProfile(sessionId) {
  await dbRun('DELETE FROM user_profiles WHERE session_id = ?', [sessionId]);
  await dbRun('DELETE FROM user_job_state WHERE session_id = ?', [sessionId]);
  return createEmptyProfile();
}

export async function getSessionJobStates(sessionId) {
  if (!sessionId) return new Map();
  const rows = await dbAll('SELECT * FROM user_job_state WHERE session_id = ?', [sessionId]);
  return new Map(rows.map((r) => [r.job_id, r]));
}

export async function upsertSessionJobState(sessionId, jobId, patch) {
  const now = new Date().toISOString();
  const cur = await dbGet('SELECT * FROM user_job_state WHERE session_id = ? AND job_id = ?', [sessionId, jobId]);
  await dbRun(
    `INSERT INTO user_job_state (session_id, job_id, status, applied_at, notes, reason_excluded, draft_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id, job_id) DO UPDATE SET
       status = excluded.status,
       applied_at = excluded.applied_at,
       notes = excluded.notes,
       reason_excluded = excluded.reason_excluded,
       draft_json = excluded.draft_json,
       updated_at = excluded.updated_at`,
    [
      sessionId,
      jobId,
      patch.status !== undefined ? patch.status : cur?.status ?? null,
      patch.appliedAt !== undefined ? patch.appliedAt : cur?.applied_at ?? null,
      patch.notes !== undefined ? patch.notes : cur?.notes ?? null,
      patch.reasonExcluded !== undefined ? patch.reasonExcluded : cur?.reason_excluded ?? null,
      patch.draftJson !== undefined ? patch.draftJson : cur?.draft_json ?? null,
      now,
    ]
  );
}

export async function clearStoredProfile() {
  const emptyProfile = {
    name: '',
    degree: '',
    university: '',
    graduation: '',
    cgpa: '',
    currentLocation: '',
    preferredLocations: ['Remote (India)', 'Bengaluru'],
    email: '',
    phone: '',
    linkedin: '',
    github: '',
    experience: [],
    projects: [],
    skills: {},
    targetRoles: [],
  };
  const now = new Date().toISOString();
  await dbRun(
    `UPDATE profile SET
      profile_json = ?,
      resume_filename = NULL,
      resume_mime = NULL,
      resume_processed_at = NULL,
      resume_source = 'cleared',
      onboarding_completed = 0
    WHERE id = 1`,
    [encryptText(JSON.stringify(emptyProfile))]
  );
  // Also wipe personalized drafts & match evidence from jobs so no PII remains
  await dbRun(`UPDATE jobs SET draft_json = NULL, match_evidence_json = NULL, match_score = 0, score_breakdown_json = NULL, resume_gaps = '', updated_at = ?`, [now]);
  return emptyProfile;
}

export function rowToJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    sourceJobId: row.source_job_id,
    dedupKey: row.dedup_key,
    dateFound: row.date_found,
    postingDate: row.posting_date,
    source: row.source,
    company: row.company,
    role: row.role,
    location: row.location,
    workArrangement: row.work_arrangement,
    locationType: row.location_type,
    originalUrl: row.original_url,
    finalUrl: row.final_url || row.original_url,
    httpStatus: row.http_status,
    validationState: row.validation_state,
    validationReason: row.validation_reason || '',
    lastCheckedAt: row.last_checked_at,
    descriptionExcerpt: row.description_excerpt || '',
    matchScore: Number(row.match_score || 0),
    scoreBreakdown: row.score_breakdown_json ? JSON.parse(row.score_breakdown_json) : null,
    matchEvidence: row.match_evidence_json ? JSON.parse(row.match_evidence_json) : null,
    keyRequirements: row.key_requirements_json ? JSON.parse(row.key_requirements_json) : [],
    resumeGaps: row.resume_gaps || '',
    mainFit: row.main_fit || '',
    status: row.status,
    appliedAt: row.applied_at,
    notes: row.notes || '',
    reasonExcluded: row.reason_excluded || '',
    draft: row.draft_json ? JSON.parse(row.draft_json) : null,
    channel: row.channel || 'standard',
    twitterHandle: row.twitter_handle || null,
    tweetUrl: row.tweet_url || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
