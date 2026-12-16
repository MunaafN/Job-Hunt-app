import * as cheerio from 'cheerio';
import { dbGet, dbRun, getStoredProfile, computeDedupKey, extractSourceJobId } from './db.js';
import { decryptText } from './crypto.js';
import { evaluateJobMatch, buildTailoredDraft } from './matcher.js';

const EXCLUDE_REGION_RE =
  /\b(us only|usa only|united states only|u\.s\. only|uk only|canada only|europe only|eu only|emea only|latam only|americas only|apac only|must reside in the us|work authorization in the us|w2 only|w-2|us citizen|green card|security clearance)\b/i;

const TECH_ROLE_RE =
  /(software|frontend|front-end|front end|full.?stack|fullstack|react|next\.?js|mern|javascript|python|node\.?js|developer|engineer|\bai\b|\bml\b|machine learning|data scien|recommender|web dev|intern)/i;

const NON_TECH_RE = /\b(video editor|drama|content writer|copywriter|sales|marketing|customer support|hr|recruiter)\b/i;

const SENIOR_TITLE_RE = /\b(senior|sr\.?|staff|principal|lead|manager|director|head of|vp|architect|iii|iv)\b/i;

export function isRemoteEligibleForIndia(location = '', country = '', workplaceType = '', text = '') {
  const combined = `${location} ${country} ${workplaceType} ${text}`.toLowerCase();
  if (EXCLUDE_REGION_RE.test(combined)) return false;

  const wp = String(workplaceType || '').toLowerCase();
  const loc = String(location || '').toLowerCase();
  const ctry = String(country || '').toLowerCase();

  const hasRemoteSignal =
    wp === 'remote' ||
    loc.includes('remote') ||
    loc.includes('work from home') ||
    loc.includes('anywhere') ||
    loc.includes('worldwide') ||
    combined.includes('remote');

  if (!hasRemoteSignal) return false;

  // Reject if country explicitly specifies a non-India country without worldwide/anywhere
  if (
    ctry &&
    !['india', 'worldwide', 'global', 'remote', 'anywhere', ''].includes(ctry) &&
    !loc.includes('india') &&
    !loc.includes('anywhere') &&
    !loc.includes('worldwide')
  ) {
    return false;
  }

  return true;
}

async function upsertTwitterJob(candidate, profile) {
  const dedupKey = computeDedupKey(candidate.source, candidate.originalUrl, candidate.company, candidate.role);
  const existing = await dbGet('SELECT id, channel FROM jobs WHERE dedup_key = ?', [dedupKey]);
  const now = new Date().toISOString();

  if (existing) {
    if (existing.channel !== 'twitter' && candidate.twitterHandle) {
      await dbRun(
        'UPDATE jobs SET twitter_handle = COALESCE(twitter_handle, ?), tweet_url = COALESCE(tweet_url, ?) WHERE id = ?',
        [candidate.twitterHandle, candidate.tweetUrl || null, existing.id]
      );
    }
    return { inserted: false, deduplicated: true, id: existing.id };
  }

  const evalRes = evaluateJobMatch(candidate, profile);
  const status = evalRes.matchScore >= 70 ? 'Ready to apply' : evalRes.matchScore >= 60 ? 'Needs review' : 'Excluded';
  const draft = evalRes.matchScore >= 70 ? buildTailoredDraft(candidate, profile, evalRes) : null;
  const id = `tw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  await dbRun(
    `INSERT INTO jobs (
      id, source_job_id, dedup_key, date_found, posting_date, source, company, role,
      location, work_arrangement, location_type, original_url, final_url, http_status,
      validation_state, validation_reason, last_checked_at, description_excerpt,
      match_score, score_breakdown_json, match_evidence_json, key_requirements_json,
      resume_gaps, main_fit, status, applied_at, notes, reason_excluded, draft_json,
      channel, twitter_handle, tweet_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'twitter', ?, ?, ?, ?)`,
    [
      id,
      extractSourceJobId(candidate.originalUrl),
      dedupKey,
      now.slice(0, 10),
      candidate.postingDate || 'Not listed',
      candidate.source,
      candidate.company,
      candidate.role,
      candidate.location || 'Remote',
      'Remote',
      'remote',
      candidate.originalUrl,
      candidate.finalUrl || candidate.originalUrl,
      200,
      candidate.validationState || 'Verified open',
      candidate.validationReason || 'Discovered from Twitter / companion remote feed.',
      now,
      candidate.descriptionExcerpt || '',
      evalRes.matchScore,
      JSON.stringify(evalRes.scoreBreakdown),
      JSON.stringify(evalRes.matchEvidence),
      JSON.stringify(candidate.keyRequirements || []),
      evalRes.resumeGaps,
      evalRes.matchEvidence.matchedSkills.slice(0, 4).join(', ') || 'Remote tech role',
      status,
      null,
      '',
      status === 'Excluded' ? evalRes.matchEvidence.explanation : '',
      draft ? JSON.stringify(draft) : null,
      candidate.twitterHandle || null,
      candidate.tweetUrl || null,
      now,
      now,
    ]
  );

  await dbRun(
    `INSERT INTO validation_audit (job_id, checked_at, previous_state, new_state, http_status, final_url, reason)
     VALUES (?, ?, 'Not checked', ?, 200, ?, ?)`,
    [
      id,
      now,
      candidate.validationState || 'Verified open',
      candidate.finalUrl || candidate.originalUrl,
      candidate.validationReason || 'Discovered via Twitter Jobs scraper.',
    ]
  );

  return { inserted: true, deduplicated: false, id };
}

async function scrapeXApiV2(bearerToken, handles, globalQuery, profile) {
  let found = 0;
  let deduped = 0;
  const notes = [];

  const handleQuery = handles.length > 0 ? `(${handles.map((h) => `from:${h.replace(/^@/, '')}`).join(' OR ')}) (remote OR "work from home")` : '';
  const queries = [globalQuery, handleQuery].filter(Boolean);

  for (const q of queries) {
    try {
      const apiUrl = `https://api.x.com/2/tweets/search/recent?query=${encodeURIComponent(q)}&max_results=25&tweet.fields=created_at,entities,author_id&expansions=author_id&user.fields=username,name`;
      const res = await fetch(apiUrl, {
        headers: { Authorization: `Bearer ${bearerToken}` },
      });
      if (!res.ok) {
        notes.push(`X API v2 returned HTTP ${res.status}`);
        continue;
      }
      const data = await res.json();
      const users = new Map((data.includes?.users || []).map((u) => [u.id, u]));

      for (const tw of data.data || []) {
        const text = String(tw.text || '');
        if (!TECH_ROLE_RE.test(text)) continue;
        if (!isRemoteEligibleForIndia('Remote', '', 'remote', text)) continue;

        const user = users.get(tw.author_id);
        const username = user?.username || 'x_user';
        const tweetUrl = `https://x.com/${username}/status/${tw.id}`;
        const extUrl =
          (tw.entities?.urls || [])
            .map((u) => u.expanded_url)
            .find((u) => u && !u.includes('twitter.com/') && !u.includes('x.com/')) || tweetUrl;

        const firstLine = text.split('\n')[0].replace(/https?:\/\/\S+/g, '').trim().slice(0, 80);
        const resUpsert = await upsertTwitterJob(
          {
            source: `X (@${username})`,
            company: user?.name || `@${username}`,
            role: firstLine || 'Remote Tech Opportunity',
            location: 'Remote (via X)',
            postingDate: tw.created_at ? tw.created_at.slice(0, 10) : 'Not listed',
            originalUrl: extUrl,
            finalUrl: extUrl,
            descriptionExcerpt: text.slice(0, 800),
            keyRequirements: [],
            twitterHandle: `@${username}`,
            tweetUrl,
            validationState: 'Needs review',
            validationReason: `Discovered via X API v2 from @${username}.`,
          },
          profile
        );
        if (resUpsert.inserted) found += 1;
        else if (resUpsert.deduplicated) deduped += 1;
      }
    } catch (e) {
      notes.push(`X API v2 error: ${e.message}`);
    }
  }

  return { found, deduped, note: notes.join('; ') };
}

async function scrapeJobfoundFeed(profile) {
  let found = 0;
  let deduped = 0;
  let statusNote = '';

  try {
    for (let page = 1; page <= 3; page++) {
      const res = await fetch(`https://jobfound.org/api/jobs?page=${page}&limit=50`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JobHuntWorkspace/1.0)' },
      });
      if (!res.ok) {
        statusNote = `Jobfound API HTTP ${res.status}`;
        break;
      }
      const data = await res.json();
      const jobs = data?.jobs || [];
      if (jobs.length === 0) break;

      for (const it of jobs) {
        const title = String(it.title || '').trim();
        const company = String(it.companyName || '').trim();
        if (!title || !company) continue;
        if (!TECH_ROLE_RE.test(title) || NON_TECH_RE.test(title) || SENIOR_TITLE_RE.test(title)) continue;
        if (!isRemoteEligibleForIndia(it.location, it.country, it.workplaceType, it.description)) continue;

        const targetUrl = it.applyUrl || (it.slug ? `https://jobfound.org/jobs/${it.slug}` : '');
        if (!targetUrl) continue;

        const skills = String(it.skills || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 8);

        const locDisplay = [it.location, it.country].filter(Boolean).join(', ') || 'Remote';
        const resUpsert = await upsertTwitterJob(
          {
            source: 'Jobfound (@Jobfound5)',
            company,
            role: title,
            location: locDisplay.toLowerCase().includes('remote') ? locDisplay : `Remote (${locDisplay})`,
            postingDate: it.postedAt ? String(it.postedAt).slice(0, 10) : 'Not listed',
            originalUrl: targetUrl,
            finalUrl: targetUrl,
            descriptionExcerpt: String(it.description || '').slice(0, 800),
            keyRequirements: skills,
            twitterHandle: '@Jobfound5',
            tweetUrl: 'https://x.com/Jobfound5',
            validationState: 'Verified open',
            validationReason: 'Discovered via Jobfound (@Jobfound5) remote feed.',
          },
          profile
        );
        if (resUpsert.inserted) found += 1;
        else if (resUpsert.deduplicated) deduped += 1;
      }
    }
  } catch (e) {
    statusNote = `Jobfound error: ${e.message}`;
  }

  return { found, deduped, note: statusNote };
}

async function scrapeFetchJobsRemote(profile) {
  let found = 0;
  let deduped = 0;
  let note = '';

  try {
    const res = await fetch('https://api.fetchjobs.in/api/v1/jobs', {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JobHuntWorkspace/1.0)' },
    });
    if (!res.ok) return { found, deduped, note: `FetchJobs API HTTP ${res.status}` };
    const data = await res.json();

    for (const it of data?.jobs || []) {
      const role = String(it.role || '').trim();
      const company = String(it.company || '').trim();
      const loc = String(it.location || '').trim();
      if (!role || !company) continue;
      if (!TECH_ROLE_RE.test(role) || NON_TECH_RE.test(role) || SENIOR_TITLE_RE.test(role)) continue;
      if (!isRemoteEligibleForIndia(loc, 'India', it.jobType || '', '')) continue;
      if (!it.applyLink) continue;

      const resUpsert = await upsertTwitterJob(
        {
          source: 'FetchJobs (@FetchJobs_in)',
          company,
          role,
          location: loc || 'Remote (India)',
          postingDate: it.createdAt ? String(it.createdAt).slice(0, 10) : 'Not listed',
          originalUrl: it.applyLink,
          finalUrl: it.applyLink,
          descriptionExcerpt: [it.batchEligible, it.jobType].filter(Boolean).join(' · '),
          keyRequirements: it.batchEligible ? [String(it.batchEligible)] : [],
          twitterHandle: '@FetchJobs_in',
          tweetUrl: 'https://x.com/FetchJobs_in',
          validationState: 'Verified open',
          validationReason: 'Discovered via FetchJobs (@FetchJobs_in) remote feed.',
        },
        profile
      );
      if (resUpsert.inserted) found += 1;
      else if (resUpsert.deduplicated) deduped += 1;
    }
  } catch (e) {
    note = `FetchJobs error: ${e.message}`;
  }

  return { found, deduped, note };
}

async function scrapeWeWorkRemotelyFeed(profile) {
  let found = 0;
  let deduped = 0;
  let note = '';

  try {
    const res = await fetch('https://weworkremotely.com/remote-jobs.rss', {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JobHuntWorkspace/1.0)' },
    });
    if (!res.ok) return { found, deduped, note: `WeWorkRemotely RSS HTTP ${res.status}` };
    const xml = await res.text();
    const $ = cheerio.load(xml, { xmlMode: true });

    const candidates = [];
    $('item')
      .slice(0, 60)
      .each((_, el) => {
        const rawTitle = $(el).find('title').text().trim();
        const link = $(el).find('link').text().trim();
        const region = $(el).find('region').text().trim();
        const pubDate = $(el).find('pubDate').text().trim();
        const desc = cheerio.load($(el).find('description').text()).text().replace(/\s+/g, ' ').trim();

        if (!rawTitle || !link) return;
        const colonIdx = rawTitle.indexOf(':');
        const company = colonIdx > 0 ? rawTitle.slice(0, colonIdx).trim() : 'WeWorkRemotely Employer';
        const role = colonIdx > 0 ? rawTitle.slice(colonIdx + 1).trim() : rawTitle;

        if (!TECH_ROLE_RE.test(role) || NON_TECH_RE.test(role) || SENIOR_TITLE_RE.test(role)) return;
        if (!isRemoteEligibleForIndia(region || 'Remote', '', 'remote', desc)) return;

        let postingDate = 'Not listed';
        if (pubDate) {
          const dt = new Date(pubDate);
          if (!Number.isNaN(dt.getTime())) postingDate = dt.toISOString().slice(0, 10);
        }

        candidates.push({
          source: 'WeWorkRemotely (@WeWorkRemotely)',
          company,
          role,
          location: region ? `Remote (${region})` : 'Remote (Worldwide)',
          postingDate,
          originalUrl: link,
          finalUrl: link,
          descriptionExcerpt: desc.slice(0, 800),
          keyRequirements: [],
          twitterHandle: '@WeWorkRemotely',
          tweetUrl: 'https://x.com/WeWorkRemotely',
          validationState: 'Verified open',
          validationReason: 'Discovered via @WeWorkRemotely official RSS feed.',
        });
      });

    for (const cand of candidates) {
      const resUpsert = await upsertTwitterJob(cand, profile);
      if (resUpsert.inserted) found += 1;
      else if (resUpsert.deduplicated) deduped += 1;
    }
  } catch (e) {
    note = `WeWorkRemotely error: ${e.message}`;
  }

  return { found, deduped, note };
}

async function probeSyndicationRateLimit(sampleHandle = 'Jobfound5') {
  try {
    const res = await fetch(`https://syndication.twitter.com/srv/timeline-profile/screen-name/${sampleHandle}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (res.status === 429) {
      return 'X public syndication is rate-limited (HTTP 429) without an X API v2 Bearer Token; used companion feeds (Jobfound, FetchJobs, WeWorkRemotely).';
    }
    if (!res.ok) {
      return `X public timeline returned HTTP ${res.status}; used companion feeds (Jobfound, FetchJobs, WeWorkRemotely).`;
    }
    return '';
  } catch {
    return 'X public syndication unreachable; used companion feeds.';
  }
}

export async function runTwitterRemoteScrape() {
  const cfg = await dbGet('SELECT * FROM twitter_config WHERE id = 1');
  const { profile } = await getStoredProfile();

  const handles = cfg?.handles_json ? JSON.parse(cfg.handles_json) : [];
  const bearerToken = process.env.X_BEARER_TOKEN || decryptText(cfg?.x_bearer_token) || '';
  const notes = [];

  let totalFound = 0;
  let totalDeduped = 0;

  if (bearerToken) {
    const xRes = await scrapeXApiV2(bearerToken, handles, cfg.search_query, profile);
    totalFound += xRes.found;
    totalDeduped += xRes.deduped;
    if (xRes.note) notes.push(xRes.note);
  } else {
    const probeNote = await probeSyndicationRateLimit(handles[0] || 'Jobfound5');
    if (probeNote) notes.push(probeNote);
  }

  // Always scrape companion remote feeds for Twitter job curators
  const [jf, fj, wwr] = await Promise.all([
    scrapeJobfoundFeed(profile),
    scrapeFetchJobsRemote(profile),
    scrapeWeWorkRemotelyFeed(profile),
  ]);

  totalFound += jf.found + fj.found + wwr.found;
  totalDeduped += jf.deduped + fj.deduped + wwr.deduped;
  for (const n of [jf.note, fj.note, wwr.note]) {
    if (n) notes.push(n);
  }

  const now = new Date().toISOString();
  const status = totalFound > 0 || notes.length === 0 ? 'completed' : 'partial';
  const summaryNote =
    notes.length > 0
      ? notes.join(' | ')
      : `Scraped ${bearerToken ? 'X API v2 + ' : ''}Jobfound (@Jobfound5), FetchJobs (@FetchJobs_in), and @WeWorkRemotely.`;

  await dbRun(
    `UPDATE twitter_config SET
      last_scraped_at = ?,
      last_scrape_status = ?,
      last_scrape_note = ?
    WHERE id = 1`,
    [now, status, summaryNote]
  );

  return {
    found: totalFound,
    deduplicated: totalDeduped,
    hasBearerToken: Boolean(bearerToken),
    status,
    note: summaryNote,
    scrapedAt: now,
  };
}
