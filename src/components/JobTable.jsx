import React from 'react';
import { ExternalLink, FileText, RefreshCw, Check, Ban } from 'lucide-react';

function StatusPill({ status }) {
  const map = {
    'Ready to apply': 'pill pill-emerald',
    Applied: 'pill pill-blue',
    'Needs review': 'pill pill-amber',
    New: 'pill pill-blue',
    Closed: 'pill pill-red',
    Expired: 'pill pill-red',
    'Link unavailable': 'pill pill-red',
    Excluded: 'pill pill-slate',
  };
  return <span className={map[status] || 'pill pill-slate'}>{status}</span>;
}

function ValidationPill({ state, reason }) {
  const map = {
    'Verified open': 'pill pill-emerald',
    'Not checked': 'pill pill-slate',
    'Needs review': 'pill pill-amber',
    'Unable to verify': 'pill pill-amber',
    Closed: 'pill pill-red',
    Expired: 'pill pill-red',
    'Link unavailable': 'pill pill-red',
  };
  return (
    <span className={map[state] || 'pill pill-slate'} title={reason || state}>
      {state}
    </span>
  );
}

function ScoreBadge({ score, explanation }) {
  const cls =
    score >= 70 ? 'score-badge score-high' : score >= 60 ? 'score-badge score-mid' : 'score-badge score-low';
  return (
    <span className={cls} title={explanation || 'Match score'}>
      {score > 0 ? score : '—'}
    </span>
  );
}

function formatShortTime(iso) {
  if (!iso) return 'Not checked';
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

export function JobTable({
  jobs,
  selectedId,
  recheckingId,
  onSelect,
  onRecheck,
  onQuickStatus,
}) {
  if (jobs.length === 0) {
    return (
      <div className="table-card" style={{ padding: '44px 24px', textAlign: 'center', color: 'var(--text-muted)' }}>
        No jobs match your current filters. Try clearing the search box or switching pipeline tabs.
      </div>
    );
  }

  return (
    <>
      <div className="table-card desktop-table-wrap">
        <table className="job-table">
          <thead>
            <tr>
              <th>Company &amp; Role</th>
              <th>Location &amp; Mode</th>
              <th>Posted / Checked</th>
              <th>Score</th>
              <th>Status &amp; Validation</th>
              <th>Primary Gap / Reason</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => {
              const isRechecking = recheckingId === job.id;
              const gapText =
                job.status === 'Excluded'
                  ? job.reasonExcluded || job.resumeGaps
                  : ['Closed', 'Expired', 'Link unavailable'].includes(job.validationState)
                  ? job.validationReason
                  : job.resumeGaps || '—';

              return (
                <tr
                  key={job.id}
                  className={`job-row ${selectedId === job.id ? 'selected' : ''}`}
                  onClick={() => onSelect(job)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelect(job);
                    }
                  }}
                >
                  <td>
                    <div className="company-name">{job.company}</div>
                    <div className="role-title">{job.role}</div>
                  </td>
                  <td>
                    <div style={{ color: 'var(--text)', fontWeight: 500 }}>{job.location}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {job.workArrangement} · {job.source}
                    </div>
                  </td>
                  <td>
                    <div className="mono" style={{ fontSize: '11.5px', color: 'var(--text)' }}>
                      {job.postingDate || 'Not listed'}
                    </div>
                    <div className="mono" style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                      {formatShortTime(job.lastCheckedAt)}
                    </div>
                  </td>
                  <td>
                    <ScoreBadge score={job.matchScore} explanation={job.matchEvidence?.explanation} />
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                      <StatusPill status={job.status} />
                      <ValidationPill state={job.validationState} reason={job.validationReason} />
                    </div>
                  </td>
                  <td style={{ maxWidth: '230px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                    {gapText}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                    <div style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-icon"
                        onClick={() => onRecheck(job.id)}
                        disabled={isRechecking}
                        title="Recheck posting link"
                        aria-label={`Recheck link for ${job.company}`}
                      >
                        <RefreshCw size={13} className={isRechecking ? 'spin' : ''} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon"
                        onClick={() => onSelect(job)}
                        title="Review details & draft"
                        aria-label={`Review details and draft for ${job.company}`}
                      >
                        <FileText size={13} />
                      </button>
                      {job.status !== 'Applied' && (
                        <button
                          type="button"
                          className="btn btn-icon"
                          onClick={() => onQuickStatus(job.id, 'Applied')}
                          title="Mark as Applied"
                          aria-label={`Mark ${job.company} as Applied`}
                        >
                          <Check size={13} />
                        </button>
                      )}
                      {job.status !== 'Excluded' && (
                        <button
                          type="button"
                          className="btn btn-icon"
                          onClick={() => onQuickStatus(job.id, 'Excluded')}
                          title="Exclude role"
                          aria-label={`Exclude ${job.company}`}
                        >
                          <Ban size={13} />
                        </button>
                      )}
                      {job.finalUrl && job.finalUrl !== '#' && (
                        <a
                          href={job.finalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-icon"
                          title="Open original posting"
                          aria-label={`Open posting for ${job.company} in new tab`}
                        >
                          <ExternalLink size={13} />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards */}
      <div className="mobile-cards-wrap">
        {jobs.map((job) => {
          const isRechecking = recheckingId === job.id;
          return (
            <div key={job.id} className="mobile-job-card" onClick={() => onSelect(job)}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                <div>
                  <div className="company-name">{job.company}</div>
                  <div className="role-title">{job.role}</div>
                </div>
                <ScoreBadge score={job.matchScore} explanation={job.matchEvidence?.explanation} />
              </div>

              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                {job.location} · {job.workArrangement} · Posted: <span className="mono">{job.postingDate}</span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                <StatusPill status={job.status} />
                <ValidationPill state={job.validationState} reason={job.validationReason} />
              </div>

              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Checked: {formatShortTime(job.lastCheckedAt)}
              </div>

              <div style={{ display: 'flex', gap: '6px', paddingTop: '4px' }} onClick={(e) => e.stopPropagation()}>
                <button type="button" className="btn" onClick={() => onSelect(job)} style={{ flex: 1, justifyContent: 'center' }}>
                  <FileText size={13} /> Review &amp; Draft
                </button>
                <button
                  type="button"
                  className="btn btn-icon"
                  onClick={() => onRecheck(job.id)}
                  disabled={isRechecking}
                  aria-label="Recheck link"
                >
                  <RefreshCw size={13} className={isRechecking ? 'spin' : ''} />
                </button>
                {job.finalUrl && job.finalUrl !== '#' && (
                  <a href={job.finalUrl} target="_blank" rel="noreferrer" className="btn btn-icon" aria-label="Open posting">
                    <ExternalLink size={13} />
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
