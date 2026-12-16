import { dbGet, dbAll, dbRun, getStoredProfile, rowToJob } from './db.js';
import { validateJobUrl } from './validator.js';
import { evaluateJobMatch, buildTailoredDraft } from './matcher.js';
import { discoverNewJobs } from './discovery.js';
import { runTwitterRemoteScrape } from './twitterScraper.js';

let activeRunPromise = null;
let schedulerTimer = null;

export function getZonedParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    hhmm: `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`,
  };
}

export function computeNextRefreshIso(scheduleTime = '08:00', timeZone = 'Asia/Kolkata') {
  try {
    const [targetH, targetM] = scheduleTime.split(':').map((n) => parseInt(n, 10));
    const now = new Date();
    const { dateStr, hhmm } = getZonedParts(now, timeZone);
    const [curH, curM] = hhmm.split(':').map((n) => parseInt(n, 10));

    const alreadyPassedToday = curH > targetH || (curH === targetH && curM >= targetM);
    const baseDate = new Date(`${dateStr}T${String(targetH).padStart(2, '0')}:${String(targetM).padStart(2, '0')}:00`);
    if (alreadyPassedToday) {
      baseDate.setDate(baseDate.getDate() + 1);
    }
    return `${baseDate.toISOString().slice(0, 10)} ${scheduleTime} (${timeZone})`;
  } catch {
    return `${scheduleTime} (${timeZone})`;
  }
}

export function isRefreshRunning() {
  return Boolean(activeRunPromise);
}

export async function validateAndUpdateSingleJob(jobId) {
  const row = await dbGet('SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!row) return null;

  const job = rowToJob(row);
  const result = await validateJobUrl(job.originalUrl, job.source);
  const now = result.checkedAt;

  let nextStatus = job.status;
  if (result.validationState === 'Closed') {
    nextStatus = 'Closed';
  } else if (result.validationState === 'Expired') {
    nextStatus = 'Expired';
  } else if (result.validationState === 'Link unavailable') {
    nextStatus = 'Link unavailable';
  } else if (result.validationState === 'Needs review' && job.status === 'New') {
    nextStatus = 'Needs review';
  }

  let nextPostingDate = job.postingDate;
  if (result.extracted?.postingDate && (!nextPostingDate || nextPostingDate === 'Not listed' || nextPostingDate === 'Unknown')) {
    nextPostingDate = result.extracted.postingDate;
  }

  const nextExcerpt = result.extracted?.description || job.descriptionExcerpt;

  const { profile } = await getStoredProfile();

  const updatedCandidate = {
    ...job,
    postingDate: nextPostingDate,
    descriptionExcerpt: nextExcerpt,
    finalUrl: result.finalUrl,
  };
  const evalRes = evaluateJobMatch(updatedCandidate, profile);

  let draftJson = row.draft_json;
  if (evalRes.matchScore >= 70 && !draftJson) {
    draftJson = JSON.stringify(buildTailoredDraft(updatedCandidate, profile, evalRes));
  }

  await dbRun(
    `UPDATE jobs SET
      final_url = ?,
      http_status = ?,
      validation_state = ?,
      validation_reason = ?,
      last_checked_at = ?,
      posting_date = ?,
      description_excerpt = ?,
      match_score = ?,
      score_breakdown_json = ?,
      match_evidence_json = ?,
      resume_gaps = ?,
      status = ?,
      draft_json = ?,
      updated_at = ?
    WHERE id = ?`,
    [
      result.finalUrl,
      result.httpStatus,
      result.validationState,
      result.reason,
      now,
      nextPostingDate,
      nextExcerpt,
      evalRes.matchScore,
      JSON.stringify(evalRes.scoreBreakdown),
      JSON.stringify(evalRes.matchEvidence),
      evalRes.resumeGaps,
      nextStatus,
      draftJson,
      now,
      jobId,
    ]
  );

  await dbRun(
    `INSERT INTO validation_audit (job_id, checked_at, previous_state, new_state, http_status, final_url, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [jobId, now, job.validationState, result.validationState, result.httpStatus, result.finalUrl, result.reason]
  );

  return rowToJob(await dbGet('SELECT * FROM jobs WHERE id = ?', [jobId]));
}

export async function runRefreshPipeline(triggerType = 'manual', options = {}) {
  if (activeRunPromise) {
    return activeRunPromise;
  }

  const isVercel = Boolean(process.env.VERCEL);
  const batchLimit = Number(options.limit || (isVercel ? 12 : 0));
  const skipDiscovery = Boolean(options.skipDiscovery);

  activeRunPromise = (async () => {
    const startedAt = new Date().toISOString();
    const runInfo = await dbRun(
      `INSERT INTO refresh_runs (started_at, trigger_type, status) VALUES (?, ?, 'running')`,
      [startedAt, triggerType]
    );
    const runId = runInfo.lastInsertRowid;

    let updated = 0;
    let closed = 0;
    let unverifiable = 0;
    let foundTotal = 0;
    let dedupTotal = 0;

    try {
      if (!skipDiscovery) {
        const discovery = await discoverNewJobs();
        const twDiscovery = await runTwitterRemoteScrape();
        foundTotal = discovery.jobsFound + twDiscovery.found;
        dedupTotal = discovery.jobsDeduplicated + twDiscovery.deduplicated;
      }

      const allTargets = await dbAll(
        `SELECT id FROM jobs WHERE status NOT IN ('Excluded') ORDER BY COALESCE(last_checked_at, '') ASC`
      );
      const targets = batchLimit > 0 ? allTargets.slice(0, batchLimit) : allTargets;

      for (const row of targets) {
        const res = await validateAndUpdateSingleJob(row.id);
        if (!res) continue;
        updated += 1;
        if (res.validationState === 'Closed' || res.validationState === 'Expired' || res.validationState === 'Link unavailable') {
          closed += 1;
        } else if (res.validationState === 'Unable to verify' || res.validationState === 'Needs review') {
          unverifiable += 1;
        }
      }

      const completedAt = new Date().toISOString();
      await dbRun(
        `UPDATE refresh_runs SET
          completed_at = ?,
          status = 'completed',
          jobs_found = ?,
          jobs_updated = ?,
          jobs_deduplicated = ?,
          jobs_closed = ?,
          jobs_unverifiable = ?
        WHERE id = ?`,
        [completedAt, foundTotal, updated, dedupTotal, closed, unverifiable, runId]
      );

      const runRow = await dbGet('SELECT * FROM refresh_runs WHERE id = ?', [runId]);
      return {
        ...runRow,
        remainingToValidate: Math.max(0, allTargets.length - targets.length),
      };
    } catch (err) {
      const completedAt = new Date().toISOString();
      await dbRun(
        `UPDATE refresh_runs SET
          completed_at = ?,
          status = 'failed',
          error_message = ?
        WHERE id = ?`,
        [completedAt, err?.message || 'Refresh failed', runId]
      );
      throw err;
    } finally {
      activeRunPromise = null;
    }
  })();

  return activeRunPromise;
}

export function startDailyScheduler() {
  if (schedulerTimer || process.env.VERCEL) return;

  schedulerTimer = setInterval(async () => {
    try {
      const settings = await dbGet('SELECT * FROM settings WHERE id = 1');
      if (!settings || !settings.enabled) return;

      const { dateStr, hhmm } = getZonedParts(new Date(), settings.timezone || 'Asia/Kolkata');
      if (settings.last_scheduled_date === dateStr) return;

      if (hhmm >= (settings.schedule_time || '08:00')) {
        await dbRun('UPDATE settings SET last_scheduled_date = ? WHERE id = 1', [dateStr]);
        await runRefreshPipeline('scheduled');
      }
    } catch (err) {
      console.error('[Scheduler] Scheduled refresh error:', err?.message || err);
    }
  }, 30_000);
}
