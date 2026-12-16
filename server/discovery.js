import * as cheerio from 'cheerio';
import { dbGet, dbRun, getStoredProfile, computeDedupKey, extractSourceJobId } from './db.js';
import { evaluateJobMatch, buildTailoredDraft } from './matcher.js';

const UNSTOP_TERMS = ['react', 'frontend', 'full stack', 'machine learning', 'ai intern', 'software'];
const GREENHOUSE_BOARDS = ['rubrik', 'enterpret', 'postman', 'browserstack', 'razorpay'];
const ASHBY_ORGS = ['aiprise', 'collinear-ai'];

function isAllowedLocation(locText, isRemoteFlag = false) {
  const l = String(locText || '').toLowerCase();
  if (isRemoteFlag) return true;
  if (l.includes('remote') || l.includes('work from home') || l.includes('pan-india') || l.includes('pan india') || l.includes('anywhere')) {
    if (l.includes('us only') || l.includes('usa only') || l.includes('uk only') || l.includes('europe')) return false;
    return true;
  }
  if (l.includes('bengaluru') || l.includes('bangalore')) return true;
  return false;
}

function isEntryLevelOrIntern(title, desc = '') {
  const t = String(title || '').toLowerCase();
  const d = String(desc || '').toLowerCase();
  if (/\b(senior|staff|principal|lead|manager|director|architect|iii|iv|3\+|4\+|5\+)\b/i.test(t)) {
    return false;
  }
  return (
    t.includes('intern') ||
    t.includes('fresher') ||
    t.includes('junior') ||
    t.includes('graduate') ||
    t.includes('trainee') ||
    /\b(sde|software engineer|frontend|full stack)\s*(i|1)\b/i.test(t) ||
    /\b0\s*[-–to]+\s*[12]\s*years?\b/i.test(d)
  );
}

function isTechRole(title) {
  const t = String(title || '').toLowerCase();
  return (
    t.includes('software') ||
    t.includes('developer') ||
    t.includes('engineer') ||
    t.includes('frontend') ||
    t.includes('front end') ||
    t.includes('full stack') ||
    t.includes('fullstack') ||
    t.includes('react') ||
    t.includes('next') ||
    t.includes('mern') ||
    t.includes('web') ||
    t.includes('ai') ||
    t.includes('ml') ||
    t.includes('machine learning') ||
    t.includes('data science') ||
    t.includes('recommender')
  );
}

function classifyLocation(locText, isRemoteFlag = false) {
  const l = String(locText || '').toLowerCase();
  if (isRemoteFlag || l.includes('remote') || l.includes('work from home') || l.includes('pan-india')) {
    return { locationType: 'remote', workArrangement: 'Remote' };
  }
  if (l.includes('bengaluru') || l.includes('bangalore')) {
    const arr = l.includes('hybrid') ? 'Hybrid' : 'On-site';
    return { locationType: 'bengaluru', workArrangement: arr };
  }
  return { locationType: 'unclear', workArrangement: 'Unknown' };
}

async function upsertDiscoveredJob(candidate, profile) {
  const dedupKey = computeDedupKey(candidate.source, candidate.originalUrl, candidate.company, candidate.role);
  const existing = await dbGet('SELECT id FROM jobs WHERE dedup_key = ?', [dedupKey]);
  const now = new Date().toISOString();

  if (existing) {
    return { inserted: false, deduplicated: true, id: existing.id };
  }

  const evalRes = evaluateJobMatch(candidate, profile);
  const status = evalRes.matchScore >= 70 ? 'Ready to apply' : evalRes.matchScore >= 60 ? 'Needs review' : 'Excluded';
  const draft = evalRes.matchScore >= 70 ? buildTailoredDraft(candidate, profile, evalRes) : null;
  const id = `disc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  await dbRun(
    `INSERT INTO jobs (
      id, source_job_id, dedup_key, date_found, posting_date, source, company, role,
      location, work_arrangement, location_type, original_url, final_url, http_status,
      validation_state, validation_reason, last_checked_at, description_excerpt,
      match_score, score_breakdown_json, match_evidence_json, key_requirements_json,
      resume_gaps, main_fit, status, applied_at, notes, reason_excluded, draft_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      extractSourceJobId(candidate.originalUrl),
      dedupKey,
      now.slice(0, 10),
      candidate.postingDate || 'Not listed',
      candidate.source,
      candidate.company,
      candidate.role,
      candidate.location,
      candidate.workArrangement,
      candidate.locationType,
      candidate.originalUrl,
      candidate.finalUrl || candidate.originalUrl,
      200,
      'Verified open',
      candidate.validationReason || 'Discovered & verified via source API.',
      now,
      candidate.descriptionExcerpt || '',
      evalRes.matchScore,
      JSON.stringify(evalRes.scoreBreakdown),
      JSON.stringify(evalRes.matchEvidence),
      JSON.stringify(candidate.keyRequirements || []),
      evalRes.resumeGaps,
      evalRes.matchEvidence.matchedSkills.slice(0, 4).join(', ') || 'Entry-level tech role',
      status,
      null,
      '',
      status === 'Excluded' ? evalRes.matchEvidence.explanation : '',
      draft ? JSON.stringify(draft) : null,
      now,
      now,
    ]
  );

  await dbRun(
    `INSERT INTO validation_audit (job_id, checked_at, previous_state, new_state, http_status, final_url, reason)
     VALUES (?, ?, 'Not checked', 'Verified open', 200, ?, ?)`,
    [id, now, candidate.finalUrl || candidate.originalUrl, candidate.validationReason || 'Discovered via source API.']
  );

  return { inserted: true, deduplicated: false, id };
}

export async function discoverNewJobs() {
  const { profile } = await getStoredProfile();

  let jobsFound = 0;
  let jobsDeduplicated = 0;

  // 1. Unstop Public Search API
  for (const term of UNSTOP_TERMS) {
    try {
      const url = `https://unstop.com/api/public/opportunity/search-result?opportunity=internships&per_page=15&oppstatus=open&searchTerm=${encodeURIComponent(term)}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JobHuntWorkspace/1.0)' },
      });
      if (!res.ok) continue;
      const json = await res.json();
      const items = json?.data?.data || [];

      for (const it of items) {
        const title = String(it.title || '').trim();
        const company = String(it.organisation?.name || '').trim();
        if (!title || !company) continue;
        if (!isTechRole(title) || !isEntryLevelOrIntern(title)) continue;

        const locs = (it.jobDetail?.locations || []).filter(Boolean);
        const locStr = locs.length > 0 ? locs.join(', ') : it.region === 'online' ? 'Remote (Work From Home - India)' : '';
        const isRemote = locs.length === 0 && it.region === 'online';
        if (!isAllowedLocation(locStr, isRemote)) continue;

        const publicUrl = it.public_url
          ? it.public_url.startsWith('http')
            ? it.public_url
            : `https://unstop.com/${it.public_url.replace(/^\/+/, '')}`
          : '';
        if (!publicUrl) continue;

        const { locationType, workArrangement } = classifyLocation(locStr, isRemote);
        const postingDate = it.updated_at ? String(it.updated_at).slice(0, 10) : 'Not listed';
        const descText = cheerio.load(it.details || '').text().replace(/\s+/g, ' ').trim().slice(0, 800);
        const skills = (it.filters || []).map((f) => f.name).filter(Boolean).slice(0, 6);

        const resUpsert = await upsertDiscoveredJob(
          {
            source: 'Unstop',
            company,
            role: title,
            location: locStr || 'Remote (Work From Home - India)',
            locationType,
            workArrangement,
            postingDate,
            originalUrl: publicUrl,
            finalUrl: publicUrl,
            descriptionExcerpt: descText,
            keyRequirements: skills.length > 0 ? skills : ['Internship', term],
            validationReason: `Discovered & verified via Unstop API (${company} — ${title}).`,
          },
          profile
        );

        if (resUpsert.inserted) jobsFound += 1;
        else if (resUpsert.deduplicated) jobsDeduplicated += 1;
      }

      await new Promise((r) => setTimeout(r, 400));
    } catch {
      // continue to next term
    }
  }

  // 2. Greenhouse Public Job Boards
  for (const board of GREENHOUSE_BOARDS) {
    try {
      const res = await fetch(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`);
      if (!res.ok) continue;
      const json = await res.json();
      const items = json?.jobs || [];

      for (const it of items) {
        const title = String(it.title || '').trim();
        const loc = String(it.location?.name || '').trim();
        if (!title || !isTechRole(title) || !isEntryLevelOrIntern(title, it.content)) continue;
        if (!isAllowedLocation(loc, false)) continue;

        const { locationType, workArrangement } = classifyLocation(loc, false);
        const companyName = board.charAt(0).toUpperCase() + board.slice(1);
        const descText = cheerio.load(it.content || '').text().replace(/\s+/g, ' ').trim().slice(0, 800);

        const resUpsert = await upsertDiscoveredJob(
          {
            source: `${companyName} Careers`,
            company: companyName,
            role: title,
            location: loc,
            locationType,
            workArrangement,
            postingDate: it.updated_at ? String(it.updated_at).slice(0, 10) : 'Not listed',
            originalUrl: it.absolute_url,
            finalUrl: it.absolute_url,
            descriptionExcerpt: descText,
            keyRequirements: [],
            validationReason: `Discovered & verified open via Greenhouse API (${title}).`,
          },
          profile
        );

        if (resUpsert.inserted) jobsFound += 1;
        else if (resUpsert.deduplicated) jobsDeduplicated += 1;
      }

      await new Promise((r) => setTimeout(r, 400));
    } catch {
      // continue
    }
  }

  // 3. Ashby Public Job Boards
  for (const org of ASHBY_ORGS) {
    try {
      const res = await fetch(`https://api.ashbyhq.com/posting-api/job-board/${org}`);
      if (!res.ok) continue;
      const json = await res.json();
      const items = json?.jobs || [];

      for (const it of items) {
        const title = String(it.title || '').trim();
        const loc = String(it.location || '').trim();
        if (!title || !isTechRole(title) || !isEntryLevelOrIntern(title, it.descriptionPlain)) continue;
        if (!isAllowedLocation(loc, Boolean(it.isRemote))) continue;

        const { locationType, workArrangement } = classifyLocation(loc, Boolean(it.isRemote));
        const companyName = org === 'collinear-ai' ? 'Collinear AI' : 'AiPrise';

        const resUpsert = await upsertDiscoveredJob(
          {
            source: 'Ashby',
            company: companyName,
            role: title,
            location: loc || 'Remote',
            locationType,
            workArrangement,
            postingDate: it.publishedAt ? String(it.publishedAt).slice(0, 10) : 'Not listed',
            originalUrl: it.jobUrl,
            finalUrl: it.jobUrl,
            descriptionExcerpt: String(it.descriptionPlain || '').slice(0, 800),
            keyRequirements: [],
            validationReason: `Discovered & verified open via Ashby API (${title}).`,
          },
          profile
        );

        if (resUpsert.inserted) jobsFound += 1;
        else if (resUpsert.deduplicated) jobsDeduplicated += 1;
      }

      await new Promise((r) => setTimeout(r, 400));
    } catch {
      // continue
    }
  }

  return { jobsFound, jobsDeduplicated };
}
