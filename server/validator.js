import * as cheerio from 'cheerio';
import { dbGet, dbRun } from './db.js';

const robotsCache = new Map(); // origin -> { fetchedAt, disallowPaths: string[] }
const domainLastHit = new Map(); // hostname -> timestamp

const CLOSED_SIGNALS = [
  'no longer accepting applications',
  'this job is no longer available',
  'position has been filled',
  'job has expired',
  'posting has expired',
  'this job is closed',
  'requisition is closed',
  'not accepting applications',
  'applications are closed',
  'role has been closed',
  'job not found',
];

const ANTIBOT_SIGNALS = [
  'verify you are human',
  'enable javascript and cookies',
  'checking your browser',
  'access denied',
  'cloudflare',
  'captcha',
  'sign in to view',
  'log in to continue',
];

const ACTIVE_JOB_SIGNALS = [
  'responsibilities',
  'requirements',
  'qualifications',
  'about the role',
  'what you will do',
  'skills required',
  'apply now',
  'internship',
  'job description',
];

export function isPublicHttpUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function waitForRateLimit(hostname) {
  const srcRow = await dbGet('SELECT rate_limit_ms FROM sources_stats WHERE domain = ?', [hostname]);
  const minDelay = Number(srcRow?.rate_limit_ms || 1500);
  const last = domainLastHit.get(hostname) || 0;
  const elapsed = Date.now() - last;
  if (elapsed < minDelay) {
    await new Promise((r) => setTimeout(r, minDelay - elapsed));
  }
  domainLastHit.set(hostname, Date.now());
}

async function isAllowedByRobots(targetUrl) {
  try {
    const u = new URL(targetUrl);
    const cached = robotsCache.get(u.origin);
    let disallowPaths = [];

    if (cached && Date.now() - cached.fetchedAt < 3600_000) {
      disallowPaths = cached.disallowPaths;
    } else {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch(`${u.origin}/robots.txt`, {
          signal: controller.signal,
          headers: { 'User-Agent': 'JobHuntWorkspaceBot/1.0 (+personal-job-tracker)' },
        });
        if (res.ok) {
          const text = await res.text();
          let inStar = false;
          for (const rawLine of text.split(/\r?\n/)) {
            const line = rawLine.split('#')[0].trim();
            if (!line) continue;
            if (/^user-agent:\s*\*/i.test(line)) {
              inStar = true;
            } else if (/^user-agent:/i.test(line)) {
              inStar = false;
            } else if (inStar && /^disallow:\s*/i.test(line)) {
              const path = line.replace(/^disallow:\s*/i, '').trim();
              if (path) disallowPaths.push(path);
            }
          }
        }
      } catch {
        // Ignore robots fetch errors; proceed cautiously
      } finally {
        clearTimeout(timer);
      }
      robotsCache.set(u.origin, { fetchedAt: Date.now(), disallowPaths });
    }

    const reqPath = u.pathname + u.search;
    for (const dis of disallowPaths) {
      if (dis === '/' || reqPath.startsWith(dis)) {
        return false;
      }
    }
    return true;
  } catch {
    return true;
  }
}

function isGenericCareersRedirect(origUrl, finalUrl) {
  try {
    const o = new URL(origUrl);
    const f = new URL(finalUrl);
    const origHadDeepPath = o.pathname.replace(/\/+$/, '').split('/').filter(Boolean).length >= 2;
    const finalPath = f.pathname.replace(/\/+$/, '').toLowerCase();
    if (origHadDeepPath && (finalPath === '' || finalPath === '/careers' || finalPath === '/jobs' || finalPath === '/internships' || finalPath.endsWith('/404'))) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function extractFromHtml(html, finalUrl) {
  const $ = cheerio.load(html);
  let jsonLdJob = null;

  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const parsed = JSON.parse($(el).contents().text());
      const items = Array.isArray(parsed) ? parsed : parsed['@graph'] || [parsed];
      for (const item of items) {
        if (item && (item['@type'] === 'JobPosting' || (Array.isArray(item['@type']) && item['@type'].includes('JobPosting')))) {
          jsonLdJob = item;
          break;
        }
      }
    } catch {
      // ignore malformed JSON-LD
    }
  });

  const pageTitle = ($('meta[property="og:title"]').attr('content') || $('title').text() || '').trim();
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
  const bodyLower = bodyText.toLowerCase();

  let postingDate = null;
  if (jsonLdJob?.datePosted) {
    postingDate = String(jsonLdJob.datePosted).slice(0, 10);
  }

  let isExpiredBySchema = false;
  if (jsonLdJob?.validThrough) {
    const validDt = new Date(jsonLdJob.validThrough);
    if (!Number.isNaN(validDt.getTime()) && validDt.getTime() < Date.now()) {
      isExpiredBySchema = true;
    }
  }

  const company = jsonLdJob?.hiringOrganization?.name || null;
  const title = jsonLdJob?.title || pageTitle || null;
  const description = jsonLdJob?.description
    ? cheerio.load(jsonLdJob.description).text().replace(/\s+/g, ' ').trim().slice(0, 800)
    : bodyText.slice(0, 600);

  let location = null;
  if (jsonLdJob?.jobLocationType === 'TELECOMMUTE') {
    location = 'Remote';
  } else if (jsonLdJob?.jobLocation) {
    const loc = Array.isArray(jsonLdJob.jobLocation) ? jsonLdJob.jobLocation[0] : jsonLdJob.jobLocation;
    const addr = loc?.address;
    if (addr) {
      location = [addr.addressLocality, addr.addressRegion, addr.addressCountry].filter(Boolean).join(', ');
    }
  }

  return {
    jsonLdJob,
    pageTitle,
    bodyLower,
    bodyLength: bodyText.length,
    postingDate,
    isExpiredBySchema,
    company,
    title,
    location,
    description,
    finalUrl,
  };
}

export async function validateJobUrl(rawUrl, sourceName = 'Unknown') {
  const checkedAt = new Date().toISOString();

  if (!rawUrl || rawUrl === '#' || !isPublicHttpUrl(rawUrl)) {
    return {
      checkedAt,
      httpStatus: null,
      finalUrl: rawUrl || '',
      validationState: 'Link unavailable',
      reason: 'Missing or invalid public HTTP(S) URL.',
      extracted: null,
    };
  }

  const u = new URL(rawUrl);

  // Reject generic portal root URLs that do not point to a specific job posting
  const pathParts = u.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  const isGenericPortal =
    (pathParts.length === 0 && !u.searchParams.has('gh_jid')) ||
    (pathParts.length === 1 && ['careers', 'jobs', 'internships', 'in'].includes(pathParts[0].toLowerCase()) && !u.searchParams.has('gh_jid'));
  if (isGenericPortal) {
    return {
      checkedAt,
      httpStatus: 200,
      finalUrl: rawUrl,
      validationState: 'Link unavailable',
      reason: 'Generic careers/portal URL without a specific job posting ID.',
      extracted: null,
    };
  }

  // Specialized public API validation for Unstop SPA listings
  if (u.hostname.endsWith('unstop.com')) {
    const idMatch = u.pathname.match(/-(\d{5,10})(?:\/|$)/);
    if (idMatch) {
      await waitForRateLimit(u.hostname);
      try {
        const apiRes = await fetch(`https://unstop.com/api/public/competition/${idMatch[1]}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JobHuntWorkspace/1.0)' },
        });
        if (apiRes.status === 404 || apiRes.status === 410) {
          recordSourceOutcome(sourceName, u.hostname, true, null);
          return {
            checkedAt,
            httpStatus: apiRes.status,
            finalUrl: rawUrl,
            validationState: 'Expired',
            reason: `Unstop HTTP ${apiRes.status}: Listing no longer exists.`,
            extracted: null,
          };
        }
        if (apiRes.ok) {
          const j = await apiRes.json();
          const comp = j?.data?.competition;
          if (!comp || !comp.title) {
            recordSourceOutcome(sourceName, u.hostname, true, null);
            return {
              checkedAt,
              httpStatus: 404,
              finalUrl: rawUrl,
              validationState: 'Expired',
              reason: 'Unstop listing ID returned empty/removed opportunity.',
              extracted: null,
            };
          }
          const endDt = comp.regnRequirements?.end_regn_dt ? new Date(comp.regnRequirements.end_regn_dt) : null;
          const isPastEnd = endDt && !Number.isNaN(endDt.getTime()) && endDt.getTime() < Date.now();
          const isClosedStatus = /closed|expired|completed/i.test(String(comp.status || ''));

          const extracted = {
            title: comp.title,
            company: comp.organisation?.name || null,
            postingDate: comp.updated_at ? String(comp.updated_at).slice(0, 10) : null,
            location: comp.jobDetail?.locations?.join(', ') || (comp.region === 'online' ? 'Remote' : null),
            description: cheerio.load(comp.details || '').text().replace(/\s+/g, ' ').trim().slice(0, 800),
          };

          if (isPastEnd || isClosedStatus) {
            recordSourceOutcome(sourceName, u.hostname, true, null);
            return {
              checkedAt,
              httpStatus: 200,
              finalUrl: rawUrl,
              validationState: 'Closed',
              reason: isPastEnd ? 'Unstop registration deadline has passed.' : `Unstop status: ${comp.status}`,
              extracted,
            };
          }

          recordSourceOutcome(sourceName, u.hostname, true, null);
          return {
            checkedAt,
            httpStatus: 200,
            finalUrl: rawUrl,
            validationState: 'Verified open',
            reason: `Verified via Unstop API (${comp.organisation?.name || 'Unstop'} — ${comp.title}).`,
            extracted,
          };
        }
      } catch {
        // fall back to standard HTML validation
      }
    }
  }

  // Specialized public API validation for Greenhouse job boards
  const ghJid = u.searchParams.get('gh_jid');
  const ghMatch = u.hostname.includes('greenhouse.io') ? u.pathname.match(/^\/([^/]+)\/jobs\/(\d+)/) : null;
  if (ghMatch || (u.hostname.includes('rubrik.com') && ghJid)) {
    const board = ghMatch ? ghMatch[1] : 'rubrik';
    const jobId = ghMatch ? ghMatch[2] : ghJid;
    await waitForRateLimit(u.hostname);
    try {
      const ghRes = await fetch(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${jobId}`);
      if (ghRes.status === 404) {
        recordSourceOutcome(sourceName, u.hostname, true, null);
        return {
          checkedAt,
          httpStatus: 404,
          finalUrl: rawUrl,
          validationState: 'Expired',
          reason: 'Greenhouse HTTP 404: Requisition is closed or removed.',
          extracted: null,
        };
      }
      if (ghRes.ok) {
        const gj = await ghRes.json();
        recordSourceOutcome(sourceName, u.hostname, true, null);
        return {
          checkedAt,
          httpStatus: 200,
          finalUrl: gj.absolute_url || rawUrl,
          validationState: 'Verified open',
          reason: `Verified open via Greenhouse API (${gj.title}).`,
          extracted: {
            title: gj.title,
            company: gj.company_name || board,
            postingDate: gj.updated_at ? String(gj.updated_at).slice(0, 10) : null,
            location: gj.location?.name || null,
            description: cheerio.load(gj.content || '').text().replace(/\s+/g, ' ').trim().slice(0, 800),
          },
        };
      }
    } catch {
      // fall back to HTML
    }
  }

  const allowed = await isAllowedByRobots(rawUrl);
  if (!allowed) {
    recordSourceOutcome(sourceName, u.hostname, false, 'Blocked by robots.txt');
    return {
      checkedAt,
      httpStatus: null,
      finalUrl: rawUrl,
      validationState: 'Unable to verify',
      reason: 'Blocked by site robots.txt policy.',
      extracted: null,
    };
  }

  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    await waitForRateLimit(u.hostname);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const res = await fetch(rawUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; JobHuntWorkspace/1.0)',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      clearTimeout(timer);

      const finalUrl = res.url || rawUrl;
      const httpStatus = res.status;

      if (httpStatus === 404 || httpStatus === 410) {
        recordSourceOutcome(sourceName, u.hostname, true, null);
        return {
          checkedAt,
          httpStatus,
          finalUrl,
          validationState: 'Expired',
          reason: `HTTP ${httpStatus}: Posting page no longer exists.`,
          extracted: null,
        };
      }

      if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
        const msg = `HTTP ${httpStatus}: Access restricted or rate-limited.`;
        recordSourceOutcome(sourceName, u.hostname, false, msg);
        return {
          checkedAt,
          httpStatus,
          finalUrl,
          validationState: 'Unable to verify',
          reason: msg,
          extracted: null,
        };
      }

      if (httpStatus >= 500) {
        lastError = `HTTP ${httpStatus} server error`;
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }

      if (isGenericCareersRedirect(rawUrl, finalUrl)) {
        recordSourceOutcome(sourceName, u.hostname, true, null);
        return {
          checkedAt,
          httpStatus,
          finalUrl,
          validationState: 'Expired',
          reason: 'Redirected to generic careers or home page.',
          extracted: null,
        };
      }

      const html = await res.text();
      const extracted = extractFromHtml(html, finalUrl);

      for (const sig of ANTIBOT_SIGNALS) {
        if (extracted.bodyLower.includes(sig) && extracted.bodyLength < 2500) {
          const msg = `Anti-bot or login wall detected ("${sig}").`;
          recordSourceOutcome(sourceName, u.hostname, false, msg);
          return {
            checkedAt,
            httpStatus,
            finalUrl,
            validationState: 'Unable to verify',
            reason: msg,
            extracted: null,
          };
        }
      }

      if (extracted.isExpiredBySchema) {
        recordSourceOutcome(sourceName, u.hostname, true, null);
        return {
          checkedAt,
          httpStatus,
          finalUrl,
          validationState: 'Expired',
          reason: 'JobPosting validThrough date has passed.',
          extracted,
        };
      }

      for (const closedSig of CLOSED_SIGNALS) {
        if (extracted.bodyLower.includes(closedSig)) {
          recordSourceOutcome(sourceName, u.hostname, true, null);
          return {
            checkedAt,
            httpStatus,
            finalUrl,
            validationState: 'Closed',
            reason: `Detected closed signal: "${closedSig}".`,
            extracted,
          };
        }
      }

      const hasJobSignals =
        Boolean(extracted.jsonLdJob) ||
        ACTIVE_JOB_SIGNALS.some((sig) => extracted.bodyLower.includes(sig));

      if (hasJobSignals && extracted.bodyLength > 150) {
        recordSourceOutcome(sourceName, u.hostname, true, null);
        return {
          checkedAt,
          httpStatus,
          finalUrl,
          validationState: 'Verified open',
          reason: extracted.jsonLdJob
            ? `HTTP ${httpStatus}: Verified via JobPosting schema.`
            : `HTTP ${httpStatus}: Accessible job page with active role content.`,
          extracted,
        };
      }

      recordSourceOutcome(sourceName, u.hostname, true, null);
      return {
        checkedAt,
        httpStatus,
        finalUrl,
        validationState: 'Needs review',
        reason: `HTTP ${httpStatus}: Page loaded but job details could not be confirmed automatically (likely JS-rendered).`,
        extracted,
      };
    } catch (err) {
      clearTimeout(timer);
      lastError = err?.name === 'AbortError' ? 'Request timed out' : err?.message || 'Network error';
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }

  recordSourceOutcome(sourceName, u.hostname, false, lastError || 'Transient network error');
  return {
    checkedAt,
    httpStatus: null,
    finalUrl: rawUrl,
    validationState: 'Unable to verify',
    reason: `Transient error: ${lastError || 'Request failed'}.`,
    extracted: null,
  };
}

async function recordSourceOutcome(sourceName, domain, success, reason) {
  const now = new Date().toISOString();
  const existing = await dbGet('SELECT source_name FROM sources_stats WHERE source_name = ?', [sourceName]);
  if (!existing) {
    await dbRun('INSERT OR IGNORE INTO sources_stats (source_name, domain) VALUES (?, ?)', [sourceName, domain]);
  }
  if (success) {
    await dbRun('UPDATE sources_stats SET last_success_at = ? WHERE source_name = ?', [now, sourceName]);
  } else {
    await dbRun('UPDATE sources_stats SET last_failure_at = ?, last_failure_reason = ? WHERE source_name = ?', [
      now,
      reason || 'Check failed',
      sourceName,
    ]);
  }
}
