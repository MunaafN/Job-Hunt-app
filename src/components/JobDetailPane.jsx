import React, { useState, useEffect } from 'react';
import {
  Bookmark,
  ExternalLink,
  RefreshCw,
  FileDown,
  Copy,
  Check,
  Sparkles,
  ArrowLeft,
} from 'lucide-react';
import { jsPDF } from 'jspdf';

function getMonogram(company) {
  const words = String(company || 'JB')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] || 'JB').slice(0, 2).toUpperCase();
}

export function JobDetailPane({
  job,
  recheckingId,
  resumeFilename,
  onBackMobile,
  onRecheck,
  onSavePatch,
  onGenerateDraft,
  onOpenResume,
}) {
  const [tab, setTab] = useState('about');
  const [editingDraft, setEditingDraft] = useState(false);
  const [coverText, setCoverText] = useState('');
  const [notes, setNotes] = useState('');
  const [appliedAt, setAppliedAt] = useState('');
  const [copied, setCopied] = useState(false);
  const [audit, setAudit] = useState([]);

  useEffect(() => {
    if (!job) return;
    setCoverText(job.draft?.coverNote || '');
    setNotes(job.notes || '');
    setAppliedAt(job.appliedAt || '');
    setEditingDraft(false);

    fetch(`/api/jobs/${job.id}/audit`)
      .then((r) => (r.ok ? r.json() : { audit: [] }))
      .then((d) => setAudit(d.audit || []))
      .catch(() => setAudit([]));
  }, [job?.id, job?.lastCheckedAt]);

  if (!job) {
    return (
      <div className="detail-column" style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
        Select a role from the list to inspect details, match evidence, and tailored cover notes.
      </div>
    );
  }

  const isRechecking = recheckingId === job.id;
  const isSaved = job.status === 'Needs review';
  const matchClass = job.matchScore >= 70 ? 'match-green' : 'match-amber';

  const handleCopy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleSavePdf = () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 20;
    const maxWidth = pageWidth - margin * 2;
    let y = 24;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(15, 23, 42);
    doc.text(`Application — ${job.company}`, margin, y);
    y += 6;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`${job.role}  |  ${job.location}`, margin, y);
    y += 5;

    doc.setFontSize(9.5);
    doc.text(`Date: ${new Date().toISOString().slice(0, 10)}`, margin, y);
    y += 5;

    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, pageWidth - margin, y);
    y += 10;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);

    for (const para of String(coverText || '').split(/\r?\n/)) {
      if (!para.trim()) {
        y += 5;
        continue;
      }
      const lines = doc.splitTextToSize(para, maxWidth);
      for (const line of lines) {
        if (y > pageHeight - margin) {
          doc.addPage();
          y = margin;
        }
        doc.text(line, margin, y);
        y += 5.5;
      }
    }

    const safeName = `Cover_Note_${job.company}_${job.role}`
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 64);
    doc.save(`${safeName}.pdf`);
  };

  const handleSaveNotesAndDraft = async () => {
    await onSavePatch(job.id, {
      coverNote: job.draft ? coverText : undefined,
      notes,
      appliedAt: appliedAt || null,
    });
    setEditingDraft(false);
  };

  return (
    <section className="detail-column" aria-label="Selected job details">
      {/* Header */}
      <div className="detail-header">
        <div className="detail-header-left">
          <button
            type="button"
            className="btn btn-icon mobile-back-btn"
            onClick={onBackMobile}
            aria-label="Back to jobs list"
          >
            <ArrowLeft size={15} />
          </button>
          <div className="company-logo-lg" aria-hidden="true">
            {getMonogram(job.company)}
          </div>
          <div>
            <h1 className="detail-role">{job.role}</h1>
            <div className="detail-meta-line">
              <span>{job.company}</span>
              <span>·</span>
              <span>{job.location}</span>
              {job.workArrangement && job.workArrangement !== 'Unknown' && (
                <>
                  <span>·</span>
                  <span>({job.workArrangement})</span>
                </>
              )}
            </div>
            <div className="detail-meta-line" style={{ marginTop: '2px' }}>
              <span>{job.source}</span>
              <span>·</span>
              <span>{job.status}</span>
              <span>·</span>
              <span className={matchClass}>{job.matchScore}% Match</span>
            </div>
          </div>
        </div>

        <div className="detail-actions">
          <button
            type="button"
            className="btn"
            onClick={() => onRecheck(job.id)}
            disabled={isRechecking}
            title="Recheck posting link"
          >
            <RefreshCw size={13} className={isRechecking ? 'spin' : ''} />
            <span>{isRechecking ? 'Checking...' : 'Recheck'}</span>
          </button>

          <button
            type="button"
            className="btn"
            onClick={() =>
              onSavePatch(job.id, {
                status: isSaved ? 'Ready to apply' : 'Needs review',
              })
            }
          >
            <Bookmark size={13} />
            <span>{isSaved ? 'Saved' : 'Save Job'}</span>
          </button>

          {job.finalUrl && job.finalUrl !== '#' && (
            <a href={job.finalUrl} target="_blank" rel="noreferrer" className="btn btn-navy">
              <span>Apply Now</span>
              <ExternalLink size={13} />
            </a>
          )}
        </div>
      </div>

      {/* Metadata Strip */}
      <div className="meta-strip-bar">
        <span>
          Validation: <strong>{job.validationState}</strong>
        </span>
        <span>·</span>
        <span>
          Posted: <strong>{job.postingDate || 'Not listed'}</strong>
        </span>
        <span>·</span>
        <span>
          Checked:{' '}
          <strong className="mono" style={{ fontSize: '11.5px' }}>
            {job.lastCheckedAt ? new Date(job.lastCheckedAt).toLocaleString() : 'Not checked'}
          </strong>
        </span>
        {job.httpStatus && (
          <>
            <span>·</span>
            <span className="mono">HTTP {job.httpStatus}</span>
          </>
        )}
      </div>

      {/* Underline Tabs */}
      <div className="detail-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'about'}
          className={`detail-tab ${tab === 'about' ? 'active' : ''}`}
          onClick={() => setTab('about')}
        >
          About the role
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'draft'}
          className={`detail-tab ${tab === 'draft' ? 'active' : ''}`}
          onClick={() => setTab('draft')}
        >
          Draft &amp; PDF
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'match'}
          className={`detail-tab ${tab === 'match' ? 'active' : ''}`}
          onClick={() => setTab('match')}
        >
          Resume Match
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'audit'}
          className={`detail-tab ${tab === 'audit' ? 'active' : ''}`}
          onClick={() => setTab('audit')}
        >
          Audit &amp; Notes ({audit.length})
        </button>
      </div>

      {/* Tab 1: About the role */}
      {tab === 'about' && (
        <div>
          <h3 className="section-title">Role Overview</h3>
          <p className="prose-text">
            {job.descriptionExcerpt
              ? job.descriptionExcerpt
              : `${job.role} at ${job.company} (${job.location}). ${job.mainFit ? `Primary alignment: ${job.mainFit}.` : ''}`}
          </p>

          <h3 className="section-title">Key Requirements</h3>
          {job.keyRequirements && job.keyRequirements.length > 0 ? (
            <ul className="bullet-list">
              {job.keyRequirements.map((req) => (
                <li key={req}>{req}</li>
              ))}
            </ul>
          ) : (
            <p className="prose-text">No structured requirement tags extracted.</p>
          )}

          <h3 className="section-title">Gaps &amp; Validation</h3>
          <ul className="bullet-list">
            <li>
              <strong>Resume gaps:</strong> {job.resumeGaps || 'None identified'}
            </li>
            <li>
              <strong>Link check:</strong> {job.validationReason || 'Not checked yet'}
            </li>
            {job.finalUrl && job.finalUrl !== '#' && (
              <li>
                <strong>Direct URL:</strong>{' '}
                <a href={job.finalUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--navy)', wordBreak: 'break-all' }}>
                  {job.finalUrl}
                </a>
              </li>
            )}
          </ul>
        </div>
      )}

      {/* Tab 2: Draft & PDF */}
      {tab === 'draft' && (
        <div>
          {job.draft ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                <h3 className="section-title" style={{ margin: 0 }}>
                  Cover Note Draft (Never auto-submitted)
                </h3>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button type="button" className="btn" onClick={() => setEditingDraft((v) => !v)}>
                    {editingDraft ? 'Cancel Edit' : 'Edit Draft'}
                  </button>
                  <button type="button" className="btn" onClick={handleSavePdf} disabled={!coverText.trim()}>
                    <FileDown size={13} />
                    <span>Save PDF</span>
                  </button>
                  <button type="button" className="btn" onClick={() => handleCopy(coverText)}>
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              {editingDraft ? (
                <div style={{ marginBottom: '12px' }}>
                  <textarea
                    className="draft-textarea"
                    value={coverText}
                    onChange={(e) => setCoverText(e.target.value)}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '8px' }}>
                    <button type="button" className="btn btn-navy" onClick={handleSaveNotesAndDraft}>
                      Save Cover Note
                    </button>
                  </div>
                </div>
              ) : (
                <p className="prose-text">{coverText}</p>
              )}

              <button type="button" className="btn" onClick={onOpenResume} style={{ fontSize: '12px' }}>
                Resume source: {resumeFilename || 'Supplied Resume'}
              </button>
            </>
          ) : (
            <div style={{ padding: '16px', background: 'var(--surface-subtle)', borderRadius: '8px', border: '1px solid var(--border)' }}>
              <p className="prose-text" style={{ marginBottom: '10px' }}>
                No tailored draft generated yet for this role.
              </p>
              <button type="button" className="btn btn-navy" onClick={() => onGenerateDraft(job.id)}>
                <Sparkles size={13} />
                <span>Generate Draft from Resume</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Resume Match */}
      {tab === 'match' && (
        <div>
          {job.scoreBreakdown && (
            <>
              <h3 className="section-title">Score Breakdown ({job.matchScore}/100)</h3>
              <ul className="bullet-list">
                <li>Location Fit: {job.scoreBreakdown.location}/30</li>
                <li>Eligibility (2027 / Fresher): {job.scoreBreakdown.eligibility}/25</li>
                <li>Technical Skills: {job.scoreBreakdown.skills}/25</li>
                <li>Projects &amp; Experience: {job.scoreBreakdown.projects}/20</li>
              </ul>
            </>
          )}

          {job.matchEvidence && (
            <>
              <h3 className="section-title">Match Evidence</h3>
              <p className="prose-text">{job.matchEvidence.explanation}</p>
            </>
          )}

          {job.draft && (
            <>
              <h3 className="section-title">Tailored Resume Summary</h3>
              <p className="prose-text">{job.draft.tailoredSummary}</p>

              <h3 className="section-title">Reordered Skills</h3>
              <pre className="prose-text mono" style={{ fontSize: '12px', background: 'var(--surface-subtle)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border)' }}>
                {job.draft.reorderedSkills}
              </pre>
            </>
          )}
        </div>
      )}

      {/* Tab 4: Audit & Notes */}
      {tab === 'audit' && (
        <div style={{ display: 'grid', gap: '14px' }}>
          <div>
            <h3 className="section-title">Application Date &amp; Notes</h3>
            <div style={{ display: 'grid', gap: '8px' }}>
              <input
                type="date"
                className="field-input"
                value={appliedAt}
                onChange={(e) => setAppliedAt(e.target.value)}
              />
              <textarea
                className="draft-textarea"
                style={{ minHeight: '90px' }}
                placeholder="Add interview notes, referral contacts, or follow-ups..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-navy" onClick={handleSaveNotesAndDraft}>
                  Save Notes
                </button>
              </div>
            </div>
          </div>

          <div>
            <h3 className="section-title">Link Validation Audit History</h3>
            {audit.length === 0 ? (
              <p className="prose-text">No validation checks recorded yet.</p>
            ) : (
              <ul className="bullet-list">
                {audit.map((a) => (
                  <li key={a.id}>
                    <span className="mono" style={{ fontSize: '11.5px' }}>
                      {new Date(a.checked_at).toLocaleString()}
                    </span>{' '}
                    — <strong>{a.new_state}</strong> {a.http_status ? `(HTTP ${a.http_status})` : ''} · {a.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Bottom About / Actions Footer Card (matching "About Stripe" box in screenshot) */}
      <div className="about-box">
        <div>
          <div style={{ fontWeight: 600, fontSize: '13.5px', color: 'var(--text)' }}>
            About {job.company} · Status: {job.status}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
            Source: {job.source} {job.twitterHandle ? `(${job.twitterHandle})` : ''} · Found {job.dateFound}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {job.status !== 'Excluded' && (
            <button
              type="button"
              className="btn"
              onClick={() => onSavePatch(job.id, { status: 'Excluded', reasonExcluded: 'Excluded by user' })}
            >
              Exclude
            </button>
          )}
          {job.status !== 'Applied' && (
            <button
              type="button"
              className="btn btn-navy"
              onClick={() =>
                onSavePatch(job.id, {
                  status: 'Applied',
                  appliedAt: appliedAt || new Date().toISOString().slice(0, 10),
                })
              }
            >
              Mark Applied
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
