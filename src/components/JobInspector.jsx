import React, { useState, useEffect } from 'react';
import { X, ExternalLink, Copy, Check, RefreshCw, Sparkles, FileDown } from 'lucide-react';
import { jsPDF } from 'jspdf';

const STATUS_OPTIONS = [
  'New',
  'Needs review',
  'Ready to apply',
  'Applied',
  'Closed',
  'Expired',
  'Link unavailable',
  'Excluded',
];

function CopyButton({ text, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <button type="button" className="btn" style={{ height: '26px', padding: '0 8px', fontSize: '11.5px' }} onClick={handleCopy}>
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

export function JobInspector({
  job,
  recheckingId,
  onClose,
  onRecheck,
  onGenerateDraft,
  onSavePatch,
}) {
  const [coverText, setCoverText] = useState('');
  const [notes, setNotes] = useState('');
  const [appliedAt, setAppliedAt] = useState('');
  const [audit, setAudit] = useState([]);
  const [savingNotes, setSavingNotes] = useState(false);

  useEffect(() => {
    if (!job) return;
    setCoverText(job.draft?.coverNote || '');
    setNotes(job.notes || '');
    setAppliedAt(job.appliedAt || '');

    fetch(`/api/jobs/${job.id}/audit`)
      .then((r) => (r.ok ? r.json() : { audit: [] }))
      .then((d) => setAudit(d.audit || []))
      .catch(() => setAudit([]));
  }, [job?.id, job?.lastCheckedAt]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!job) return null;

  const handleSaveNotes = async () => {
    setSavingNotes(true);
    await onSavePatch(job.id, { notes, appliedAt: appliedAt || null, coverNote: job.draft ? coverText : undefined });
    setSavingNotes(false);
  };

  const handleDownloadPdf = () => {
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

    const paragraphs = String(coverText || '').split(/\r?\n/);
    for (const para of paragraphs) {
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

  return (
    <div className="drawer-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={`${job.company} job details`}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
              {job.source} · Posted: {job.postingDate}
            </div>
            <h2 style={{ fontSize: '16.5px', fontWeight: 600, margin: 0 }}>
              {job.company} — {job.role}
            </h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className="btn"
              style={{ height: '30px', fontSize: '12px' }}
              onClick={() => onRecheck(job.id)}
              disabled={recheckingId === job.id}
            >
              <RefreshCw size={13} className={recheckingId === job.id ? 'spin' : ''} />
              <span>Recheck</span>
            </button>
            {job.finalUrl && job.finalUrl !== '#' && (
              <a href={job.finalUrl} target="_blank" rel="noreferrer" className="btn" style={{ height: '30px', fontSize: '12px' }}>
                <ExternalLink size={13} />
                <span>Posting</span>
              </a>
            )}
            <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close details panel">
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="drawer-body">
          {/* Status & Explicit Apply */}
          <div className="section-block">
            <div className="section-heading">
              <span>Application Status</span>
              <span className="mono" style={{ fontSize: '11.5px', color: 'var(--text)' }}>
                Score: {job.matchScore > 0 ? `${job.matchScore}/100` : '0/100'}
              </span>
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                className="select-input"
                value={job.status}
                onChange={(e) => onSavePatch(job.id, { status: e.target.value })}
                aria-label="Change application status"
              >
                {STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              {job.status !== 'Applied' && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    onSavePatch(job.id, {
                      status: 'Applied',
                      appliedAt: appliedAt || new Date().toISOString().slice(0, 10),
                    })
                  }
                >
                  <Check size={13} />
                  <span>Mark as Applied</span>
                </button>
              )}
              {job.status !== 'Excluded' && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => onSavePatch(job.id, { status: 'Excluded', reasonExcluded: 'Excluded by user' })}
                >
                  Exclude
                </button>
              )}
            </div>
          </div>

          {/* Link Validation Details */}
          <div className="section-block">
            <div className="section-heading">
              <span>Link Validation</span>
              <span className="mono" style={{ fontSize: '11px' }}>
                {job.httpStatus ? `HTTP ${job.httpStatus}` : 'No HTTP status'}
              </span>
            </div>
            <div className="detail-grid">
              <div>
                <div className="detail-label">Validation State</div>
                <div className="detail-val">{job.validationState}</div>
              </div>
              <div>
                <div className="detail-label">Last Checked</div>
                <div className="detail-val mono" style={{ fontSize: '11.5px' }}>
                  {job.lastCheckedAt ? new Date(job.lastCheckedAt).toLocaleString() : 'Not checked'}
                </div>
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <div className="detail-label">Reason &amp; Final URL</div>
                <div className="detail-val" style={{ fontWeight: 400 }}>
                  {job.validationReason || '—'}
                </div>
                {job.finalUrl && (
                  <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)', wordBreak: 'break-all', marginTop: '3px' }}>
                    {job.finalUrl}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Score Breakdown & Evidence */}
          {job.scoreBreakdown && (
            <div className="section-block">
              <div className="section-heading">
                <span>Match Score Breakdown</span>
              </div>
              <div className="score-bars" style={{ marginBottom: '8px' }}>
                {[
                  { label: 'Location Fit', val: job.scoreBreakdown.location, max: 30 },
                  { label: 'Eligibility (2027 / Fresher)', val: job.scoreBreakdown.eligibility, max: 25 },
                  { label: 'Technical Skills', val: job.scoreBreakdown.skills, max: 25 },
                  { label: 'Projects & Experience', val: job.scoreBreakdown.projects, max: 20 },
                ].map((item) => (
                  <div key={item.label} className="score-bar-item">
                    <div className="score-bar-top">
                      <span style={{ color: 'var(--text-secondary)' }}>{item.label}</span>
                      <span className="mono" style={{ fontWeight: 600 }}>
                        {item.val}/{item.max}
                      </span>
                    </div>
                    <div className="score-track">
                      <div className="score-fill" style={{ width: `${(item.val / item.max) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
              {job.matchEvidence && (
                <div className="draft-box" style={{ fontSize: '12px' }}>
                  <strong>Evidence:</strong> {job.matchEvidence.explanation}
                  {job.matchEvidence.matchedProjects?.length > 0 && (
                    <div style={{ marginTop: '4px' }}>
                      <strong>Matched projects/exp:</strong> {job.matchEvidence.matchedProjects.join(', ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Requirements */}
          {job.keyRequirements?.length > 0 && (
            <div className="section-block">
              <div className="section-heading">
                <span>Key Requirements</span>
              </div>
              <div className="tag-row">
                {job.keyRequirements.map((req) => (
                  <span key={req} className="tech-tag">
                    {req}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Notes & Applied Date */}
          <div className="section-block">
            <div className="section-heading">
              <span>Application Notes &amp; Date</span>
              <button type="button" className="btn" style={{ height: '24px', fontSize: '11px' }} onClick={handleSaveNotes} disabled={savingNotes}>
                {savingNotes ? 'Saving...' : 'Save Notes'}
              </button>
            </div>
            <div style={{ display: 'grid', gap: '8px' }}>
              <input
                type="date"
                className="field-input"
                value={appliedAt}
                onChange={(e) => setAppliedAt(e.target.value)}
                aria-label="Application date"
              />
              <textarea
                className="draft-textarea"
                style={{ minHeight: '72px' }}
                placeholder="Add interview notes, referral contacts, or follow-up reminders..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          {/* Tailored Draft */}
          <div className="section-block">
            <div className="section-heading">
              <span>Tailored Application Draft</span>
              {!job.draft && (
                <button type="button" className="btn" style={{ height: '26px', fontSize: '11.5px' }} onClick={() => onGenerateDraft(job.id)}>
                  <Sparkles size={12} />
                  <span>Generate Draft</span>
                </button>
              )}
            </div>
            {job.draft ? (
              <div style={{ display: 'grid', gap: '12px' }}>
                <div className="draft-box">{job.draft.missingKeywords}</div>
                <div>
                  <div className="section-heading">
                    <span>Tailored Summary</span>
                    <CopyButton text={job.draft.tailoredSummary} label="Copy Summary" />
                  </div>
                  <div className="draft-box">{job.draft.tailoredSummary}</div>
                </div>
                <div>
                  <div className="section-heading">
                    <span>Reordered Skills</span>
                    <CopyButton text={job.draft.reorderedSkills} label="Copy Skills" />
                  </div>
                  <div className="draft-box mono" style={{ fontSize: '11.5px' }}>
                    {job.draft.reorderedSkills}
                  </div>
                </div>
                <div>
                  <div className="section-heading">
                    <span>Cover Note (Editable — never auto-submitted)</span>
                    <div style={{ display: 'inline-flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: '26px', padding: '0 8px', fontSize: '11.5px' }}
                        onClick={handleDownloadPdf}
                        disabled={!coverText.trim()}
                        title="Download cover note as PDF"
                      >
                        <FileDown size={12} />
                        <span>Save PDF</span>
                      </button>
                      <CopyButton text={coverText} label="Copy Cover Note" />
                    </div>
                  </div>
                  <textarea
                    className="draft-textarea"
                    value={coverText}
                    onChange={(e) => setCoverText(e.target.value)}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
                    <button type="button" className="btn" onClick={handleSaveNotes} disabled={savingNotes}>
                      Save Cover Note
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="draft-box" style={{ color: 'var(--text-secondary)' }}>
                No draft generated yet. Click "Generate Draft" above if you want to prepare an application for this role.
              </div>
            )}
          </div>

          {/* Validation Audit History */}
          {audit.length > 0 && (
            <div className="section-block">
              <div className="section-heading">
                <span>Validation Audit History</span>
              </div>
              <div style={{ display: 'grid', gap: '6px' }}>
                {audit.map((a) => (
                  <div key={a.id} className="draft-box" style={{ padding: '8px 10px', fontSize: '11.5px' }}>
                    <span className="mono">{new Date(a.checked_at).toLocaleString()}</span> —{' '}
                    <strong>{a.new_state}</strong> {a.http_status ? `(HTTP ${a.http_status})` : ''} · {a.reason}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
