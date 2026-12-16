import React, { useState, useEffect, useMemo } from 'react';
import { RefreshCw, Plus, X, ExternalLink, KeyRound } from 'lucide-react';
import { JobDetailPane } from './JobDetailPane';

function getMonogram(company) {
  const words = String(company || 'JB')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] || 'JB').slice(0, 2).toUpperCase();
}

export function TwitterJobsView({
  jobs,
  searchQuery,
  minScore,
  sortBy,
  recheckingId,
  resumeFilename,
  onRecheck,
  onSavePatch,
  onGenerateDraft,
  onOpenResume,
  onScraped,
  onBanner,
}) {
  const [config, setConfig] = useState({
    handles: [],
    searchQuery: '',
    hasBearerToken: false,
    lastScrapedAt: null,
    lastScrapeNote: '',
  });
  const [newHandle, setNewHandle] = useState('');
  const [bearerInput, setBearerInput] = useState('');
  const [showTokenBox, setShowTokenBox] = useState(false);
  const [scraping, setScraping] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const loadConfig = async () => {
    try {
      const r = await fetch('/api/twitter/config');
      if (r.ok) setConfig(await r.json());
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadConfig();
  }, []);

  const twitterJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return jobs
      .filter((j) => {
        if (j.channel !== 'twitter') return false;
        if (j.locationType !== 'remote') return false;
        if (j.status === 'Excluded') return false;
        if (minScore > 0 && j.matchScore < minScore) return false;
        if (q) {
          const hay = [j.company, j.role, j.location, j.source, j.twitterHandle, j.resumeGaps]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'score') return b.matchScore - a.matchScore;
        if (sortBy === 'checked') return (b.lastCheckedAt || '').localeCompare(a.lastCheckedAt || '');
        return (b.postingDate || '').localeCompare(a.postingDate || '');
      });
  }, [jobs, searchQuery, minScore, sortBy]);

  useEffect(() => {
    if (twitterJobs.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!twitterJobs.some((j) => j.id === selectedId)) {
      setSelectedId(twitterJobs[0].id);
    }
  }, [twitterJobs, selectedId]);

  const selectedJob = twitterJobs.find((j) => j.id === selectedId) || null;

  const saveConfig = async (patch) => {
    try {
      const res = await fetch('/api/twitter/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const updated = await res.json();
        setConfig((prev) => ({ ...prev, ...updated }));
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  };

  const handleAddHandle = async (e) => {
    e.preventDefault();
    const cleaned = newHandle.trim().replace(/^@/, '');
    if (!cleaned) return;
    const nextHandles = [...new Set([...(config.handles || []), cleaned])];
    const ok = await saveConfig({ handles: nextHandles });
    if (ok) {
      setNewHandle('');
      onBanner({ type: 'success', text: `Added @${cleaned} to monitored Twitter accounts.` });
    }
  };

  const handleRemoveHandle = async (h) => {
    const nextHandles = (config.handles || []).filter((x) => x !== h);
    await saveConfig({ handles: nextHandles });
  };

  const handleSaveToken = async (e) => {
    e.preventDefault();
    if (!bearerInput.trim()) return;
    const ok = await saveConfig({ xBearerToken: bearerInput.trim() });
    if (ok) {
      setBearerInput('');
      setShowTokenBox(false);
      onBanner({ type: 'success', text: 'X API v2 Bearer Token saved securely on the server.' });
    }
  };

  const handleScrapeNow = async () => {
    setScraping(true);
    onBanner({ type: 'info', text: 'Scraping Twitter remote feeds & monitored job accounts...' });
    try {
      await saveConfig({ searchQuery: config.searchQuery });
      const res = await fetch('/api/twitter/scrape', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        onBanner({ type: 'error', text: data.error || 'Twitter scrape failed.' });
      } else {
        await loadConfig();
        await onScraped();
        onBanner({
          type: 'success',
          text: `Twitter remote scrape complete: ${data.result.found} new remote roles found, ${data.result.deduplicated} deduplicated.`,
        });
      }
    } catch {
      onBanner({ type: 'error', text: 'Network error while scraping Twitter remote jobs.' });
    } finally {
      setScraping(false);
    }
  };

  const liveXSearchUrl = `https://x.com/search?q=${encodeURIComponent(config.searchQuery || 'remote intern hiring')}&f=live`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Compact Twitter Controls Strip */}
      <div
        style={{
          padding: '10px 20px',
          borderBottom: '1px solid var(--border)',
          background: 'var(--surface-subtle)',
          display: 'grid',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text)' }}>Remote-only X Feeds:</span>
            {(config.handles || []).map((h) => (
              <span
                key={h}
                className="chip"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'var(--surface)', border: '1px solid var(--border)' }}
              >
                <a href={`https://x.com/${h}`} target="_blank" rel="noreferrer" style={{ color: 'var(--text)', textDecoration: 'none' }}>
                  @{h}
                </a>
                <button
                  type="button"
                  onClick={() => handleRemoveHandle(h)}
                  aria-label={`Remove @${h}`}
                  style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', color: 'var(--text-muted)', display: 'inline-flex' }}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            <form onSubmit={handleAddHandle} style={{ display: 'inline-flex', gap: '4px' }}>
              <input
                className="field-input"
                style={{ height: '24px', width: '115px', fontSize: '11.5px', padding: '0 8px' }}
                placeholder="+ @handle"
                value={newHandle}
                onChange={(e) => setNewHandle(e.target.value)}
              />
              <button type="submit" className="btn" style={{ height: '24px', padding: '0 8px', fontSize: '11.5px' }}>
                <Plus size={11} />
              </button>
            </form>
          </div>

          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn" style={{ height: '28px', fontSize: '12px' }} onClick={() => setShowTokenBox((v) => !v)}>
              <KeyRound size={12} />
              <span>{config.hasBearerToken ? 'X API Connected' : 'X API Token'}</span>
            </button>
            <a href={liveXSearchUrl} target="_blank" rel="noreferrer" className="btn" style={{ height: '28px', fontSize: '12px' }}>
              <span>Live X</span>
              <ExternalLink size={12} />
            </a>
            <button type="button" className="btn btn-navy" style={{ height: '28px', fontSize: '12px' }} onClick={handleScrapeNow} disabled={scraping}>
              <RefreshCw size={12} className={scraping ? 'spin' : ''} />
              <span>{scraping ? 'Scraping...' : 'Scrape Remote'}</span>
            </button>
          </div>
        </div>

        {showTokenBox && (
          <form onSubmit={handleSaveToken} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="password"
              className="field-input"
              style={{ height: '28px', flex: 1, minWidth: '220px', fontSize: '12px' }}
              placeholder="Paste X API v2 Bearer Token (stored privately on server)"
              value={bearerInput}
              onChange={(e) => setBearerInput(e.target.value)}
            />
            <button type="submit" className="btn btn-navy" style={{ height: '28px', fontSize: '12px' }}>
              Save Token
            </button>
          </form>
        )}
      </div>

      {/* Careerist Split Grid */}
      <div className={`split-grid ${mobileDetailOpen ? 'mobile-detail-active' : ''}`}>
        <div className="cards-column" role="listbox" aria-label="Twitter remote jobs">
          {twitterJobs.length === 0 ? (
            <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              No remote Twitter jobs match. Click <strong>Scrape Remote</strong> above.
            </div>
          ) : (
            twitterJobs.map((job) => {
              const isSelected = selectedJob?.id === job.id;
              return (
                <button
                  key={job.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`job-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => {
                    setSelectedId(job.id);
                    setMobileDetailOpen(true);
                  }}
                >
                  <div className="company-logo-sm" aria-hidden="true">
                    {getMonogram(job.company)}
                  </div>
                  <div className="job-card-body">
                    <div className="job-card-title">{job.role}</div>
                    <div className="job-card-company">
                      {job.company} · {job.location}
                    </div>
                    <div className="job-card-metric">
                      <span>{job.twitterHandle || job.source}</span>
                      <span>·</span>
                      <span className={job.matchScore >= 70 ? 'match-green' : 'match-amber'}>
                        {job.matchScore}% Match
                      </span>
                    </div>
                    <div className="job-card-tags">
                      <div className="tag-list">
                        <span className="chip">Remote</span>
                        {(job.keyRequirements || []).slice(0, 2).map((req) => (
                          <span key={req} className="chip">
                            {req}
                          </span>
                        ))}
                      </div>
                      <span className="card-date">{job.postingDate || 'Recent'}</span>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <JobDetailPane
          job={selectedJob}
          recheckingId={recheckingId}
          resumeFilename={resumeFilename}
          onBackMobile={() => setMobileDetailOpen(false)}
          onRecheck={onRecheck}
          onSavePatch={onSavePatch}
          onGenerateDraft={onGenerateDraft}
          onOpenResume={onOpenResume}
        />
      </div>
    </div>
  );
}
