import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import {
  dbGet,
  dbAll,
  dbRun,
  initDatabase,
  getStoredProfile,
  getSessionProfile,
  saveSessionProfile,
  markSessionOnboardingCompleted,
  clearSessionProfile,
  getSessionJobStates,
  upsertSessionJobState,
  rowToJob,
  computeDedupKey,
  extractSourceJobId,
} from './db.js';
import {
  encryptText,
  timingSafeCompare,
  verifyResumeMagicBytes,
  signSessionId,
  verifySessionId,
} from './crypto.js';
import { validateJobUrl, isPublicHttpUrl } from './validator.js';
import { evaluateJobMatch, buildTailoredDraft } from './matcher.js';
import { extractResumeText, parseProfileFromResumeText } from './resume.js';
import {
  runRefreshPipeline,
  validateAndUpdateSingleJob,
  isRefreshRunning,
  computeNextRefreshIso,
} from './scheduler.js';
import { runTwitterRemoteScrape } from './twitterScraper.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Security headers on all responses
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
  next();
});

// Prevent caching of sensitive identity / resume / token responses
app.use(['/api/profile', '/api/resume', '/api/auth', '/api/twitter'], (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
});

// Same-origin CSRF check on mutating API requests
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS' || req.path.startsWith('/cron/')) {
    return next();
  }
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      const origHost = new URL(origin).host;
      if (origHost !== host) {
        return res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      }
    } catch {
      return res.status(403).json({ error: 'Invalid origin header.' });
    }
  }
  next();
});

// In-memory brute-force protection for login
const loginAttempts = new Map(); // ip -> { count, resetAt }

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    return { blocked: false };
  }
  if (entry.count >= 5) {
    return { blocked: true, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { blocked: false };
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60_000 });
  } else {
    entry.count += 1;
  }
}

// Ensure DB schema & seed exist on every serverless cold start
app.use('/api', async (_req, _res, next) => {
  try {
    await initDatabase();
    next();
  } catch (err) {
    next(err);
  }
});

// Optional passcode gate when APP_PASSWORD is set (recommended for public Vercel)
function getSessionToken(password) {
  return crypto.createHmac('sha256', password).update('job-hunt-session-v1').digest('hex');
}

function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

app.get('/api/auth/status', (req, res) => {
  const pw = process.env.APP_PASSWORD;
  if (!pw) return res.json({ required: false, authenticated: true });
  const cookies = parseCookies(req.headers.cookie);
  const valid = cookies.jh_session ? timingSafeCompare(cookies.jh_session, getSessionToken(pw)) : false;
  res.json({ required: true, authenticated: valid });
});

app.post('/api/auth/login', (req, res) => {
  const pw = process.env.APP_PASSWORD;
  if (!pw) return res.json({ ok: true });

  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
  const limit = checkLoginRateLimit(ip);
  if (limit.blocked) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${limit.retryAfterSec}s.` });
  }

  const supplied = String(req.body?.password || '');
  if (!timingSafeCompare(supplied, pw)) {
    recordFailedLogin(ip);
    return res.status(401).json({ error: 'Incorrect passcode.' });
  }

  loginAttempts.delete(ip);
  const token = getSessionToken(pw);
  res.setHeader(
    'Set-Cookie',
    `jh_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${
      process.env.VERCEL ? '; Secure' : ''
    }`
  );
  res.json({ ok: true });
});

app.post('/api/auth/logout', (_req, res) => {
  res.setHeader(
    'Set-Cookie',
    `jh_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${process.env.VERCEL ? '; Secure' : ''}`
  );
  res.json({ ok: true });
});

app.use('/api', (req, res, next) => {
  const pw = process.env.APP_PASSWORD;
  if (!pw) return next();
  if (req.path === '/health' || req.path.startsWith('/auth/') || req.path.startsWith('/cron/')) {
    return next();
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.jh_session && timingSafeCompare(cookies.jh_session, getSessionToken(pw))) return next();
  res.status(401).json({ error: 'Passcode required.', authRequired: true });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const name = String(file.originalname || '').toLowerCase();
    const ok =
      name.endsWith('.pdf') ||
      name.endsWith('.docx') ||
      file.mimetype === 'application/pdf' ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (!ok) {
      cb(new Error('Only PDF and DOCX files are supported.'));
      return;
    }
    cb(null, true);
  },
});

const ALLOWED_STATUSES = new Set([
  'New',
  'Needs review',
  'Ready to apply',
  'Applied',
  'Closed',
  'Expired',
  'Link unavailable',
  'Excluded',
]);

// Assign or verify per-visitor signed session cookie (jh_uid) so each user's resume & actions stay isolated
app.use('/api', (req, res, next) => {
  if (req.path === '/health' || req.path.startsWith('/cron/')) {
    return next();
  }
  const cookies = parseCookies(req.headers.cookie);
  let sid = verifySessionId(cookies.jh_uid);
  if (!sid) {
    sid = crypto.randomUUID();
    const signed = signSessionId(sid);
    res.setHeader(
      'Set-Cookie',
      `jh_uid=${encodeURIComponent(signed)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${
        process.env.VERCEL ? '; Secure' : ''
      }`
    );
  }
  req.sessionId = sid;
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, refreshing: isRefreshRunning(), vercel: Boolean(process.env.VERCEL) });
});

app.get('/api/jobs', async (req, res) => {
  const rows = await dbAll('SELECT * FROM jobs ORDER BY match_score DESC, updated_at DESC');
  const sessionStates = await getSessionJobStates(req.sessionId);
  const userProf = await getSessionProfile(req.sessionId);
  const hasPersonalProfile =
    userProf.resumeSource === 'uploaded' || userProf.resumeSource === 'manual';

  const result = rows.map((r) => {
    const job = rowToJob(r);
    const st = sessionStates.get(job.id);

    if (hasPersonalProfile) {
      const evalRes = evaluateJobMatch(job, userProf.profile);
      job.matchScore = evalRes.matchScore;
      job.scoreBreakdown = evalRes.scoreBreakdown;
      job.matchEvidence = evalRes.matchEvidence;
      job.resumeGaps = evalRes.resumeGaps;
      if (!st?.draft_json) {
        job.draft = evalRes.matchScore >= 70 ? buildTailoredDraft(job, userProf.profile, evalRes) : null;
      }
    }

    if (st) {
      if (st.status) job.status = st.status;
      if (st.applied_at !== null && st.applied_at !== undefined) job.appliedAt = st.applied_at;
      if (st.notes !== null && st.notes !== undefined) job.notes = st.notes;
      if (st.reason_excluded !== null && st.reason_excluded !== undefined) job.reasonExcluded = st.reason_excluded;
      if (st.draft_json) job.draft = JSON.parse(st.draft_json);
    }
    return job;
  });

  result.sort((a, b) => b.matchScore - a.matchScore);
  res.json({ jobs: result });
});

app.get('/api/jobs/:id/audit', async (req, res) => {
  const rows = await dbAll(
    'SELECT * FROM validation_audit WHERE job_id = ? ORDER BY checked_at DESC LIMIT 20',
    [req.params.id]
  );
  res.json({ audit: rows });
});

app.post('/api/jobs', async (req, res) => {
  try {
    const body = req.body || {};
    const url = String(body.url || '').trim();
    let company = String(body.company || '').trim();
    let role = String(body.role || '').trim();
    let location = String(body.location || '').trim() || 'Unknown';
    const source =
      String(body.source || '').trim() || (url ? new URL(url).hostname.replace(/^www\./, '') : 'Manual');
    let postingDate = String(body.postingDate || '').trim() || 'Not listed';
    const reqs = Array.isArray(body.keyRequirements)
      ? body.keyRequirements
      : String(body.keyRequirements || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
    const notes = String(body.notes || '').trim();

    if (url && !isPublicHttpUrl(url)) {
      return res.status(400).json({ error: 'Please enter a valid public http:// or https:// URL.' });
    }

    if (!url && (!company || !role)) {
      return res.status(400).json({ error: 'Provide either a posting URL or both Company and Role.' });
    }

    const dedupKey = computeDedupKey(source, url, company, role);
    const dup = await dbGet('SELECT id, company, role FROM jobs WHERE dedup_key = ?', [dedupKey]);
    if (dup) {
      return res.status(409).json({
        error: `Duplicate role detected: already tracked as "${dup.company} — ${dup.role}".`,
        existingId: dup.id,
      });
    }

    let validation = {
      checkedAt: null,
      httpStatus: null,
      finalUrl: url || '#',
      validationState: url ? 'Not checked' : 'Needs review',
      reason: url ? 'Pending check' : 'Added manually without URL.',
      extracted: null,
    };

    if (url) {
      validation = await validateJobUrl(url, source);
      if (validation.extracted) {
        if (!company && validation.extracted.company) company = validation.extracted.company;
        if (!role && validation.extracted.title) role = validation.extracted.title;
        if (location === 'Unknown' && validation.extracted.location) location = validation.extracted.location;
        if (postingDate === 'Not listed' && validation.extracted.postingDate) postingDate = validation.extracted.postingDate;
      }
    }

    if (!company) company = 'Unknown Company';
    if (!role) role = 'Software / Intern Role';

    const locLower = location.toLowerCase();
    const locationType =
      locLower.includes('remote') || locLower.includes('work from home')
        ? 'remote'
        : locLower.includes('bengaluru') || locLower.includes('bangalore')
        ? 'bengaluru'
        : 'unclear';
    const workArrangement = locLower.includes('remote')
      ? 'Remote'
      : locLower.includes('hybrid')
      ? 'Hybrid'
      : locLower.includes('on-site') || locLower.includes('onsite')
      ? 'On-site'
      : 'Unknown';

    const { profile } = await getStoredProfile();

    const candidate = {
      company,
      role,
      location,
      workArrangement,
      locationType,
      keyRequirements: reqs,
      descriptionExcerpt: validation.extracted?.description || '',
    };
    const evalRes = evaluateJobMatch(candidate, profile);

    let status = 'New';
    if (validation.validationState === 'Closed') status = 'Closed';
    else if (validation.validationState === 'Expired') status = 'Expired';
    else if (validation.validationState === 'Link unavailable') status = 'Link unavailable';
    else if (
      validation.validationState === 'Needs review' ||
      validation.validationState === 'Unable to verify' ||
      locationType === 'unclear'
    ) {
      status = 'Needs review';
    } else if (evalRes.matchScore >= 70) {
      status = 'Ready to apply';
    } else if (evalRes.matchScore >= 60) {
      status = 'Needs review';
    } else {
      status = 'Excluded';
    }

    const draft = evalRes.matchScore >= 70 ? buildTailoredDraft(candidate, profile, evalRes) : null;
    const now = new Date().toISOString();
    const id = `job-${Date.now()}`;

    await dbRun(
      `INSERT INTO jobs (
        id, source_job_id, dedup_key, date_found, posting_date, source, company, role,
        location, work_arrangement, location_type, original_url, final_url, http_status,
        validation_state, validation_reason, last_checked_at, description_excerpt,
        match_score, score_breakdown_json, match_evidence_json, key_requirements_json,
        resume_gaps, main_fit, status, applied_at, notes, reason_excluded, draft_json,
        channel, twitter_handle, tweet_url, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'standard', NULL, NULL, ?, ?)`,
      [
        id,
        extractSourceJobId(url),
        dedupKey,
        now.slice(0, 10),
        postingDate,
        source,
        company,
        role,
        location,
        workArrangement,
        locationType,
        url || '#',
        validation.finalUrl || url || '#',
        validation.httpStatus,
        validation.validationState,
        validation.reason,
        validation.checkedAt,
        validation.extracted?.description || '',
        evalRes.matchScore,
        JSON.stringify(evalRes.scoreBreakdown),
        JSON.stringify(evalRes.matchEvidence),
        JSON.stringify(reqs),
        evalRes.resumeGaps,
        evalRes.matchEvidence.matchedSkills.slice(0, 4).join(', ') || 'General match',
        status,
        null,
        notes,
        status === 'Excluded' ? evalRes.matchEvidence.explanation : '',
        draft ? JSON.stringify(draft) : null,
        now,
        now,
      ]
    );

    if (validation.checkedAt) {
      await dbRun(
        `INSERT INTO validation_audit (job_id, checked_at, previous_state, new_state, http_status, final_url, reason)
         VALUES (?, ?, 'Not checked', ?, ?, ?, ?)`,
        [id, validation.checkedAt, validation.validationState, validation.httpStatus, validation.finalUrl, validation.reason]
      );
    }

    const saved = rowToJob(await dbGet('SELECT * FROM jobs WHERE id = ?', [id]));
    res.status(201).json({ job: saved });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Failed to add role' });
  }
});

app.patch('/api/jobs/:id', async (req, res) => {
  const row = await dbGet('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Job not found' });

  const job = rowToJob(row);
  const sessionStates = await getSessionJobStates(req.sessionId);
  const curState = sessionStates.get(job.id);
  const { status, notes, appliedAt, coverNote, reasonExcluded } = req.body || {};

  let nextStatus = curState?.status || job.status;
  if (status !== undefined) {
    if (!ALLOWED_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid status value.' });
    }
    nextStatus = status;
  }

  let nextAppliedAt = curState?.applied_at ?? job.appliedAt;
  if (appliedAt !== undefined) nextAppliedAt = appliedAt;
  else if (nextStatus === 'Applied' && !nextAppliedAt) nextAppliedAt = new Date().toISOString().slice(0, 10);

  let nextDraft = curState?.draft_json ? JSON.parse(curState.draft_json) : job.draft;
  if (coverNote !== undefined) {
    nextDraft = { ...(nextDraft || {}), coverNote: String(coverNote) };
  }

  const nextNotes = notes !== undefined ? String(notes) : curState?.notes ?? job.notes;
  const nextExcluded = reasonExcluded !== undefined ? String(reasonExcluded) : curState?.reason_excluded ?? job.reasonExcluded;

  await upsertSessionJobState(req.sessionId, job.id, {
    status: nextStatus,
    notes: nextNotes,
    appliedAt: nextAppliedAt,
    reasonExcluded: nextExcluded,
    draftJson: nextDraft ? JSON.stringify(nextDraft) : null,
  });

  res.json({
    job: {
      ...job,
      status: nextStatus,
      notes: nextNotes,
      appliedAt: nextAppliedAt,
      reasonExcluded: nextExcluded,
      draft: nextDraft,
    },
  });
});

app.post('/api/jobs/:id/recheck', async (req, res) => {
  try {
    const updated = await validateAndUpdateSingleJob(req.params.id);
    if (!updated) return res.status(404).json({ error: 'Job not found' });
    res.json({ job: updated });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Recheck failed' });
  }
});

app.post('/api/jobs/:id/draft', async (req, res) => {
  const row = await dbGet('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Job not found' });

  const job = rowToJob(row);
  const { profile } = await getSessionProfile(req.sessionId);
  const evalRes = evaluateJobMatch(job, profile);
  const draft = buildTailoredDraft(job, profile, evalRes);

  await upsertSessionJobState(req.sessionId, job.id, {
    draftJson: JSON.stringify(draft),
  });
  res.json({ job: { ...job, draft } });
});

app.get('/api/sources', async (_req, res) => {
  const sources = await dbAll('SELECT * FROM sources_stats ORDER BY source_name ASC');
  const jobs = await dbAll('SELECT source, validation_state FROM jobs');

  const enriched = sources.map((s) => {
    const matching = jobs.filter((j) => j.source === s.source_name);
    return {
      ...s,
      activeCount: matching.filter((j) => j.validation_state === 'Verified open').length,
      closedCount: matching.filter((j) => ['Closed', 'Expired', 'Link unavailable'].includes(j.validation_state)).length,
      unverifiableCount: matching.filter((j) => ['Unable to verify', 'Needs review', 'Not checked'].includes(j.validation_state)).length,
      totalCount: matching.length,
    };
  });

  res.json({ sources: enriched });
});

app.get('/api/refresh/status', async (_req, res) => {
  const settings = await dbGet('SELECT * FROM settings WHERE id = 1');
  const runs = await dbAll('SELECT * FROM refresh_runs ORDER BY id DESC LIMIT 10');
  const lastCompleted = runs.find((r) => r.status === 'completed') || null;
  res.json({
    running: isRefreshRunning(),
    settings,
    lastRefreshedAt: lastCompleted?.completed_at || null,
    nextRefresh: computeNextRefreshIso(settings?.schedule_time || '08:00', settings?.timezone || 'Asia/Kolkata'),
    runs,
  });
});

app.post('/api/refresh', async (req, res) => {
  if (isRefreshRunning()) {
    return res.status(409).json({ error: 'A refresh run is already in progress.' });
  }
  try {
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const skipDiscovery = req.query.skipDiscovery === '1';
    const run = await runRefreshPipeline('manual', { limit, skipDiscovery });
    res.json({ run });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Refresh failed' });
  }
});

// Vercel Cron endpoint (daily 8:00 AM IST = 02:30 UTC)
app.get('/api/cron/refresh', async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Unauthorized cron trigger.' });
  }
  try {
    const run = await runRefreshPipeline('scheduled', { limit: 15 });
    res.json({ ok: true, run });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Scheduled refresh failed' });
  }
});

app.put('/api/settings/schedule', async (req, res) => {
  const { scheduleTime, timezone, enabled } = req.body || {};
  if (scheduleTime && !/^\d{2}:\d{2}$/.test(scheduleTime)) {
    return res.status(400).json({ error: 'Schedule time must be HH:MM (24-hour format).' });
  }
  if (timezone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    } catch {
      return res.status(400).json({ error: 'Invalid IANA timezone.' });
    }
  }
  const cur = await dbGet('SELECT * FROM settings WHERE id = 1');
  const nextTime = scheduleTime || cur.schedule_time;
  const nextTz = timezone || cur.timezone;
  const nextEnabled = enabled === undefined ? cur.enabled : enabled ? 1 : 0;

  await dbRun('UPDATE settings SET schedule_time = ?, timezone = ?, enabled = ? WHERE id = 1', [
    nextTime,
    nextTz,
    nextEnabled,
  ]);
  const updated = await dbGet('SELECT * FROM settings WHERE id = 1');
  res.json({
    settings: updated,
    nextRefresh: computeNextRefreshIso(updated.schedule_time, updated.timezone),
  });
});

app.get('/api/profile', async (req, res) => {
  const data = await getSessionProfile(req.sessionId);
  res.json({
    profile: data.profile,
    resumeFilename: data.resumeFilename,
    resumeProcessedAt: data.resumeProcessedAt,
    resumeSource: data.resumeSource,
    onboardingCompleted: data.onboardingCompleted,
  });
});

async function rescoreAllJobs(profile) {
  const rows = await dbAll('SELECT * FROM jobs');
  const now = new Date().toISOString();
  for (const r of rows) {
    const job = rowToJob(r);
    const evalRes = evaluateJobMatch(job, profile);
    await dbRun(
      `UPDATE jobs SET
        match_score = ?,
        score_breakdown_json = ?,
        match_evidence_json = ?,
        resume_gaps = ?,
        updated_at = ?
      WHERE id = ?`,
      [
        evalRes.matchScore,
        JSON.stringify(evalRes.scoreBreakdown),
        JSON.stringify(evalRes.matchEvidence),
        evalRes.resumeGaps,
        now,
        job.id,
      ]
    );
  }
}

app.put('/api/profile', async (req, res) => {
  const { profile } = req.body || {};
  if (!profile || typeof profile !== 'object') {
    return res.status(400).json({ error: 'Invalid profile payload.' });
  }
  const now = await saveSessionProfile(req.sessionId, profile, { source: 'manual' });

  res.json({ profile, resumeProcessedAt: now, resumeSource: 'manual', onboardingCompleted: true });
});

app.post('/api/profile/onboarding-skip', async (req, res) => {
  await markSessionOnboardingCompleted(req.sessionId);
  res.json({ ok: true, onboardingCompleted: true });
});

app.post('/api/resume/upload', upload.single('resume'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please select a PDF or DOCX file.' });
    }
    const sigCheck = verifyResumeMagicBytes(req.file.buffer, req.file.originalname, req.file.mimetype);
    if (!sigCheck.ok) {
      return res.status(400).json({ error: sigCheck.reason });
    }

    const rawText = await extractResumeText(req.file.buffer, req.file.originalname, req.file.mimetype);
    const { profile: curProfile } = await getSessionProfile(req.sessionId);
    const extractedProfile = parseProfileFromResumeText(rawText, curProfile);

    const now = await saveSessionProfile(req.sessionId, extractedProfile, {
      filename: req.file.originalname,
      mime: req.file.mimetype,
      source: 'uploaded',
    });

    res.json({
      profile: extractedProfile,
      resumeFilename: req.file.originalname,
      resumeProcessedAt: now,
      resumeSource: 'uploaded',
      onboardingCompleted: true,
    });
  } catch (err) {
    const status =
      err?.code === 'SCANNED_PDF' || err?.code === 'EMPTY_DOCX' || err?.code === 'UNSUPPORTED_TYPE' ? 422 : 500;
    res.status(status).json({ error: err?.message || 'Failed to parse resume.', code: err?.code });
  }
});

app.delete('/api/profile/resume', async (req, res) => {
  try {
    const clearedProfile = await clearSessionProfile(req.sessionId);
    res.json({
      ok: true,
      profile: clearedProfile,
      resumeFilename: null,
      resumeProcessedAt: null,
      resumeSource: 'cleared',
      onboardingCompleted: false,
    });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Failed to clear resume and profile data.' });
  }
});

app.get('/api/twitter/config', async (_req, res) => {
  const row = await dbGet('SELECT * FROM twitter_config WHERE id = 1');
  const hasEnvToken = Boolean(process.env.X_BEARER_TOKEN);
  res.json({
    handles: row?.handles_json ? JSON.parse(row.handles_json) : [],
    searchQuery: row?.search_query || '',
    hasBearerToken: hasEnvToken || Boolean(row?.x_bearer_token),
    lastScrapedAt: row?.last_scraped_at || null,
    lastScrapeStatus: row?.last_scrape_status || null,
    lastScrapeNote: row?.last_scrape_note || '',
  });
});

app.put('/api/twitter/config', async (req, res) => {
  const { handles, searchQuery, xBearerToken, clearToken } = req.body || {};
  const cur = await dbGet('SELECT * FROM twitter_config WHERE id = 1');

  const nextHandles = Array.isArray(handles)
    ? [...new Set(handles.map((h) => String(h).trim().replace(/^@/, '')).filter(Boolean))]
    : JSON.parse(cur.handles_json || '[]');
  const nextQuery = searchQuery !== undefined ? String(searchQuery).trim() : cur.search_query;

  let nextToken = cur.x_bearer_token;
  if (clearToken) nextToken = null;
  else if (typeof xBearerToken === 'string' && xBearerToken.trim()) nextToken = encryptText(xBearerToken.trim());

  await dbRun(`UPDATE twitter_config SET handles_json = ?, search_query = ?, x_bearer_token = ? WHERE id = 1`, [
    JSON.stringify(nextHandles),
    nextQuery,
    nextToken,
  ]);

  res.json({
    handles: nextHandles,
    searchQuery: nextQuery,
    hasBearerToken: Boolean(process.env.X_BEARER_TOKEN || nextToken),
  });
});

app.post('/api/twitter/scrape', async (_req, res) => {
  try {
    const result = await runTwitterRemoteScrape();
    res.json({ result });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'Twitter remote scrape failed' });
  }
});

// Serve built frontend locally if dist exists (Vercel serves dist/ via CDN)
if (!process.env.VERCEL) {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }
}

app.use((err, _req, res, _next) => {
  res.status(400).json({ error: err?.message || 'Bad request' });
});

export default app;
