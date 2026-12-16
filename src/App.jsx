import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Search, Plus, Download, RefreshCw, Menu } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { JobDetailPane } from './components/JobDetailPane';
import { TwitterJobsView } from './components/TwitterJobsView';
import { SourcesAudit } from './components/SourcesAudit';
import { ProfileView } from './components/ProfileView';
import { AddJobModal } from './components/AddJobModal';
import { RulesModal } from './components/RulesModal';
import { ResumeOnboarding } from './components/ResumeOnboarding';

const PAGE_SIZE = 20;

function getMonogram(company) {
  const words = String(company || 'JB')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] || 'JB').slice(0, 2).toUpperCase();
}

export default function App() {
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [authState, setAuthState] = useState({ checked: false, required: false, authenticated: true });
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState('');
  const [profileData, setProfileData] = useState(null);
  const [refreshInfo, setRefreshInfo] = useState(null);
  const [activeTab, setActiveTab] = useState('jobs');
  const [searchQuery, setSearchQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState('all');
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [minScore, setMinScore] = useState(0);
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('score');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selectedJobId, setSelectedJobId] = useState(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [recheckingId, setRecheckingId] = useState(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [banner, setBanner] = useState(null);
  const searchInputRef = useRef(null);

  const loadAll = useCallback(async () => {
    try {
      const authRes = await fetch('/api/auth/status');
      if (authRes.ok) {
        const auth = await authRes.json();
        setAuthState({ checked: true, required: auth.required, authenticated: auth.authenticated });
        if (auth.required && !auth.authenticated) {
          setLoading(false);
          return;
        }
      }
      const [jobsRes, profRes, refRes] = await Promise.all([
        fetch('/api/jobs'),
        fetch('/api/profile'),
        fetch('/api/refresh/status'),
      ]);
      if (jobsRes.ok) {
        const jd = await jobsRes.json();
        setJobs(jd.jobs || []);
      }
      if (profRes.ok) setProfileData(await profRes.json());
      if (refRes.ok) setRefreshInfo(await refRes.json());
    } catch {
      setBanner({ type: 'error', text: 'Failed to connect to the Job Hunt server.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const counts = useMemo(() => {
    const excludedStates = new Set(['Excluded', 'Closed', 'Expired', 'Link unavailable']);
    return {
      twitter: jobs.filter((j) => j.channel === 'twitter' && j.locationType === 'remote' && j.status !== 'Excluded').length,
      applied: jobs.filter((j) => j.status === 'Applied').length,
      saved: jobs.filter((j) => j.status === 'Needs review').length,
      excluded: jobs.filter((j) => excludedStates.has(j.status)).length,
    };
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const excludedStates = new Set(['Excluded', 'Closed', 'Expired', 'Link unavailable']);

    return jobs
      .filter((job) => {
        if (activeTab === 'jobs' && (excludedStates.has(job.status) || job.status === 'Applied')) return false;
        if (activeTab === 'applications' && job.status !== 'Applied') return false;
        if (activeTab === 'saved' && job.status !== 'Needs review') return false;
        if (activeTab === 'excluded' && !excludedStates.has(job.status)) return false;

        if (remoteOnly && job.locationType !== 'remote') return false;
        if (!remoteOnly && locationFilter !== 'all' && job.locationType !== locationFilter) return false;
        if (minScore > 0 && job.matchScore < minScore) return false;
        if (statusFilter !== 'all' && job.validationState !== statusFilter) return false;

        if (q) {
          const hay = [
            job.company,
            job.role,
            job.location,
            job.source,
            job.validationState,
            job.resumeGaps,
            ...(job.keyRequirements || []),
          ]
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
  }, [jobs, activeTab, locationFilter, remoteOnly, minScore, statusFilter, searchQuery, sortBy]);

  const pagedJobs = useMemo(() => filteredJobs.slice(0, visibleCount), [filteredJobs, visibleCount]);

  useEffect(() => {
    if (pagedJobs.length === 0) {
      setSelectedJobId(null);
      return;
    }
    if (!pagedJobs.some((j) => j.id === selectedJobId)) {
      setSelectedJobId(pagedJobs[0].id);
    }
  }, [pagedJobs, selectedJobId]);

  const selectedJob = useMemo(() => pagedJobs.find((j) => j.id === selectedJobId) || null, [pagedJobs, selectedJobId]);

  const handleRecheck = async (id) => {
    setRecheckingId(id);
    setBanner(null);
    try {
      const res = await fetch(`/api/jobs/${id}/recheck`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'error', text: data.error || 'Link recheck failed.' });
      } else {
        setJobs((prev) => prev.map((j) => (j.id === id ? data.job : j)));
        setBanner({
          type: 'info',
          text: `${data.job.company}: ${data.job.validationState} — ${data.job.validationReason}`,
        });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error while rechecking posting link.' });
    } finally {
      setRecheckingId(null);
    }
  };

  const handleSavePatch = async (id, patch) => {
    try {
      const res = await fetch(`/api/jobs/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (res.ok) {
        setJobs((prev) => prev.map((j) => (j.id === id ? data.job : j)));
        setBanner({ type: 'success', text: `Updated ${data.job.company} (${data.job.status}).` });
      } else {
        setBanner({ type: 'error', text: data.error || 'Update failed.' });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error while saving changes.' });
    }
  };

  const handleGenerateDraft = async (id) => {
    try {
      const res = await fetch(`/api/jobs/${id}/draft`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setJobs((prev) => prev.map((j) => (j.id === id ? data.job : j)));
      }
    } catch {
      setBanner({ type: 'error', text: 'Failed to generate draft.' });
    }
  };

  const handleRefreshNow = async () => {
    setBanner({ type: 'info', text: 'Discovering new jobs and validating active links...' });
    setRefreshInfo((prev) => (prev ? { ...prev, running: true } : prev));
    try {
      let res = await fetch('/api/refresh', { method: 'POST' });
      let data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'error', text: data.error || 'Refresh failed.' });
        return;
      }

      let totalFound = data.run.jobs_found || 0;
      let totalUpdated = data.run.jobs_updated || 0;
      let totalDedup = data.run.jobs_deduplicated || 0;
      let remaining = data.run.remainingToValidate || 0;

      // On Vercel (batched mode), chain remaining validation batches automatically
      while (remaining > 0) {
        setBanner({
          type: 'info',
          text: `Found ${totalFound} new jobs. Validating remaining ${remaining} links...`,
        });
        res = await fetch('/api/refresh?skipDiscovery=1&limit=12', { method: 'POST' });
        data = await res.json();
        if (!res.ok) break;
        totalUpdated += data.run.jobs_updated || 0;
        remaining = data.run.remainingToValidate || 0;
      }

      await loadAll();
      setBanner({
        type: 'success',
        text: `Refresh complete: ${totalFound} new jobs found, ${totalUpdated} checked, ${totalDedup} deduplicated.`,
      });
    } catch {
      setBanner({ type: 'error', text: 'Refresh request failed.' });
    }
  };

  const handleSaveSchedule = async (payload) => {
    try {
      const res = await fetch('/api/settings/schedule', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        setRefreshInfo((prev) => ({ ...prev, settings: data.settings, nextRefresh: data.nextRefresh }));
        setBanner({ type: 'success', text: `Daily schedule updated: ${data.nextRefresh}` });
      } else {
        setBanner({ type: 'error', text: data.error || 'Could not update schedule.' });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error while updating schedule.' });
    }
  };

  const handleClearResume = async () => {
    try {
      const res = await fetch('/api/profile/resume', { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        setProfileData(data);
        await loadAll();
        setBanner({ type: 'success', text: 'Resume, personal details, and personalized drafts cleared.' });
      } else {
        setBanner({ type: 'error', text: data.error || 'Could not clear resume.' });
      }
    } catch {
      setBanner({ type: 'error', text: 'Network error while clearing resume.' });
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setAuthState((prev) => ({ ...prev, authenticated: false }));
    setRulesModalOpen(false);
  };

  const handleExportCsv = () => {
    const headers = [
      'Company',
      'Role',
      'Location',
      'Work Arrangement',
      'Posting Date',
      'Validation State',
      'Last Checked',
      'Final URL',
      'Match Score',
      'Status',
      'Applied Date',
      'Resume Gaps',
      'Notes',
    ];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredJobs.map((j) =>
      [
        j.company,
        j.role,
        j.location,
        j.workArrangement,
        j.postingDate,
        j.validationState,
        j.lastCheckedAt || 'Not checked',
        j.finalUrl || j.originalUrl,
        j.matchScore,
        j.status,
        j.appliedAt || '',
        j.resumeGaps,
        j.notes || '',
      ]
        .map(esc)
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `job_tracker_${activeTab}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isSplitList = ['jobs', 'applications', 'saved', 'excluded'].includes(activeTab);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passcode }),
      });
      if (!res.ok) {
        const d = await res.json();
        setAuthError(d.error || 'Invalid passcode.');
        return;
      }
      setPasscode('');
      setLoading(true);
      await loadAll();
    } catch {
      setAuthError('Network error while unlocking.');
    }
  };

  if (authState.checked && authState.required && !authState.authenticated) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg)', padding: '16px' }}>
        <form
          onSubmit={handleLogin}
          style={{
            width: 'min(360px, 100%)',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '10px',
            padding: '22px',
            display: 'grid',
            gap: '12px',
          }}
        >
          <div>
            <h2 style={{ margin: '0 0 4px', fontSize: '16px', fontWeight: 700 }}>Job Hunt Workspace</h2>
            <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
              Enter your workspace passcode to view your private tracker and resume.
            </div>
          </div>
          {authError && <div style={{ fontSize: '12px', color: 'var(--red)' }}>{authError}</div>}
          <input
            type="password"
            className="field-input"
            placeholder="Workspace passcode"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            required
          />
          <button type="submit" className="btn btn-navy" style={{ justifyContent: 'center' }}>
            Unlock Workspace
          </button>
        </form>
      </div>
    );
  }

  if (profileData && profileData.onboardingCompleted === false) {
    return (
      <ResumeOnboarding
        initialProfile={profileData.profile}
        onCompleted={() => {
          loadAll();
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={activeTab}
        setActiveTab={(t) => {
          setActiveTab(t);
          setMobileDetailOpen(false);
        }}
        counts={counts}
        profile={profileData?.profile}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onOpenSettings={() => setRulesModalOpen(true)}
      />

      <div className="main-col">
        {/* Top Search & Filter Bar */}
        <header className="top-header">
          <div className="search-row">
            <button
              type="button"
              className="btn btn-icon mobile-menu-btn"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
            >
              <Menu size={16} />
            </button>
            <div className="search-box-wrap">
              <Search size={15} className="search-box-icon" />
              <input
                ref={searchInputRef}
                className="search-box-input"
                placeholder="Search job titles, companies, or keywords..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search job titles, companies, or keywords"
              />
            </div>
            <button type="button" className="btn" onClick={handleRefreshNow} disabled={refreshInfo?.running}>
              <RefreshCw size={13} className={refreshInfo?.running ? 'spin' : ''} />
              <span>{refreshInfo?.running ? 'Refreshing...' : 'Refresh'}</span>
            </button>
            <button type="button" className="btn" onClick={handleExportCsv}>
              <Download size={13} />
              <span>Export</span>
            </button>
            <button type="button" className="btn btn-navy" onClick={() => setAddModalOpen(true)}>
              <Plus size={13} />
              <span>Add Role</span>
            </button>
          </div>

          {(isSplitList || activeTab === 'twitter') && (
            <div className="filter-strip">
              <div className="filter-pills-left">
                {activeTab !== 'twitter' && (
                  <>
                    <select
                      className="pill-select"
                      value={locationFilter}
                      onChange={(e) => {
                        setLocationFilter(e.target.value);
                        setRemoteOnly(false);
                      }}
                      aria-label="Filter by location"
                    >
                      <option value="all">Bengaluru &amp; Remote</option>
                      <option value="bengaluru">Bengaluru, KA</option>
                      <option value="remote">Remote (India)</option>
                    </select>

                    <button
                      type="button"
                      className="toggle-pill"
                      onClick={() => setRemoteOnly((v) => !v)}
                      aria-pressed={remoteOnly}
                    >
                      <span>Remote</span>
                      <span className={`switch-track ${remoteOnly ? 'on' : ''}`}>
                        <span className="switch-knob" />
                      </span>
                    </button>
                  </>
                )}

                <select
                  className="pill-select"
                  value={minScore}
                  onChange={(e) => setMinScore(Number(e.target.value))}
                  aria-label="Minimum match score"
                >
                  <option value={0}>Match (Any)</option>
                  <option value={70}>Match (70%+)</option>
                  <option value={80}>Match (80%+)</option>
                  <option value={90}>Match (90%+)</option>
                </select>

                {activeTab !== 'twitter' && (
                  <select
                    className="pill-select"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    aria-label="Filter by validation state"
                  >
                    <option value="all">Validation (All)</option>
                    <option value="Verified open">Verified open</option>
                    <option value="Needs review">Needs review</option>
                    <option value="Link unavailable">Link unavailable</option>
                    <option value="Closed">Closed</option>
                  </select>
                )}
              </div>

              <div className="filter-pills-right">
                <span className="count-label">
                  {activeTab === 'twitter' ? `${counts.twitter} remote jobs` : `${filteredJobs.length} jobs found`}
                </span>
                <select
                  className="pill-select"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  aria-label="Sort jobs"
                >
                  <option value="score">Most relevant</option>
                  <option value="date">Newest posted</option>
                  <option value="checked">Last checked</option>
                </select>
              </div>
            </div>
          )}
        </header>

        {banner && (
          <div className={`status-banner ${banner.type}`} role="status">
            <span>{banner.text}</span>
            <button
              type="button"
              className="btn"
              style={{ height: '24px', padding: '0 8px', fontSize: '11px' }}
              onClick={() => setBanner(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active View */}
        {activeTab === 'twitter' ? (
          <TwitterJobsView
            jobs={jobs}
            searchQuery={searchQuery}
            minScore={minScore}
            sortBy={sortBy}
            recheckingId={recheckingId}
            resumeFilename={profileData?.resumeFilename}
            onRecheck={handleRecheck}
            onSavePatch={handleSavePatch}
            onGenerateDraft={handleGenerateDraft}
            onOpenResume={() => setActiveTab('profile')}
            onScraped={loadAll}
            onBanner={setBanner}
          />
        ) : activeTab === 'sources' ? (
          <div className="page-scroll">
            <SourcesAudit
              refreshInfo={refreshInfo}
              onRefreshNow={handleRefreshNow}
              onSaveSchedule={handleSaveSchedule}
            />
          </div>
        ) : activeTab === 'profile' ? (
          <div className="page-scroll">
            <ProfileView
              profileData={profileData}
              onProfileUpdated={(updated) => {
                setProfileData(updated);
                loadAll();
              }}
              onClearResume={handleClearResume}
            />
          </div>
        ) : loading ? (
          <div className="page-scroll" style={{ textAlign: 'center', color: 'var(--text-muted)', paddingTop: '48px' }}>
            Loading tracked roles...
          </div>
        ) : (
          <div className={`split-grid ${mobileDetailOpen ? 'mobile-detail-active' : ''}`}>
            {/* Left Cards Column */}
            <div className="cards-column" role="listbox" aria-label="Tracked jobs">
              {pagedJobs.length === 0 ? (
                <div style={{ padding: '28px 14px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                  No jobs match your current filters.
                </div>
              ) : (
                pagedJobs.map((job) => {
                  const isSelected = selectedJob?.id === job.id;
                  const isBroken = ['Closed', 'Expired', 'Link unavailable'].includes(job.validationState);
                  return (
                    <button
                      key={job.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`job-card ${isSelected ? 'selected' : ''}`}
                      onClick={() => {
                        setSelectedJobId(job.id);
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
                          <span>{job.source}</span>
                          <span>·</span>
                          <span className={job.matchScore >= 70 ? 'match-green' : 'match-amber'}>
                            {job.matchScore > 0 ? `${job.matchScore}% Match` : 'Excluded'}
                          </span>
                        </div>
                        <div className="job-card-tags">
                          <div className="tag-list">
                            {job.workArrangement && job.workArrangement !== 'Unknown' && (
                              <span className="chip">{job.workArrangement}</span>
                            )}
                            {isBroken && <span className="chip chip-red">{job.validationState}</span>}
                            {!isBroken && job.validationState === 'Needs review' && (
                              <span className="chip chip-warn">Needs review</span>
                            )}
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

              {filteredJobs.length > visibleCount && (
                <button
                  type="button"
                  className="btn"
                  style={{ justifyContent: 'center' }}
                  onClick={() => setVisibleCount((v) => v + PAGE_SIZE)}
                >
                  Load more ({filteredJobs.length - visibleCount} remaining)
                </button>
              )}
            </div>

            {/* Right Detail Column */}
            <JobDetailPane
              job={selectedJob}
              recheckingId={recheckingId}
              resumeFilename={profileData?.resumeFilename}
              onBackMobile={() => setMobileDetailOpen(false)}
              onRecheck={handleRecheck}
              onSavePatch={handleSavePatch}
              onGenerateDraft={handleGenerateDraft}
              onOpenResume={() => setActiveTab('profile')}
            />
          </div>
        )}
      </div>

      <AddJobModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onAdded={(newJob) => {
          setJobs((prev) => [newJob, ...prev]);
          setSelectedJobId(newJob.id);
          setBanner({
            type: 'success',
            text: `Added ${newJob.company} — ${newJob.role} (${newJob.validationState}).`,
          });
        }}
      />

      <RulesModal
        open={rulesModalOpen}
        onClose={() => setRulesModalOpen(false)}
        refreshInfo={refreshInfo}
        onRefreshNow={handleRefreshNow}
        onSaveSchedule={handleSaveSchedule}
        profile={profileData?.profile}
        authRequired={authState.required}
        onClearResume={handleClearResume}
        onLogout={handleLogout}
      />
    </div>
  );
}
