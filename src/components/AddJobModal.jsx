import React, { useState, useEffect } from 'react';
import { X, AlertCircle } from 'lucide-react';

export function AddJobModal({ open, onClose, onAdded }) {
  const [url, setUrl] = useState('');
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [location, setLocation] = useState('Remote (India)');
  const [source, setSource] = useState('');
  const [postingDate, setPostingDate] = useState('');
  const [requirements, setRequirements] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: url.trim(),
          company: company.trim(),
          role: role.trim(),
          location: location.trim(),
          source: source.trim(),
          postingDate: postingDate.trim() || 'Not listed',
          keyRequirements: requirements,
          notes: notes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not add role.');
      } else {
        setUrl('');
        setCompany('');
        setRole('');
        setRequirements('');
        setNotes('');
        onAdded(data.job);
        onClose();
      }
    } catch {
      setError('Network error while validating and adding role.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Add job role">
      <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="modal-header">
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Add &amp; Validate Role</h3>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close modal">
            <X size={14} />
          </button>
        </div>
        <div className="modal-body">
          {error && (
            <div className="status-banner error" style={{ marginBottom: 0 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <AlertCircle size={14} />
                {error}
              </span>
            </div>
          )}
          <div>
            <label className="field-label">Posting URL (validated &amp; checked for duplicates)</label>
            <input
              className="field-input"
              placeholder="https://boards.greenhouse.io/..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label className="field-label">Company (optional if URL extracts)</label>
              <input className="field-input" value={company} onChange={(e) => setCompany(e.target.value)} />
            </div>
            <div>
              <label className="field-label">Role (optional if URL extracts)</label>
              <input className="field-input" value={role} onChange={(e) => setRole(e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label className="field-label">Location / Work Mode</label>
              <input className="field-input" value={location} onChange={(e) => setLocation(e.target.value)} />
            </div>
            <div>
              <label className="field-label">Source (auto-detected from URL)</label>
              <input className="field-input" placeholder="e.g. Unstop, Greenhouse" value={source} onChange={(e) => setSource(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="field-label">Posting Date (leave blank if unknown)</label>
            <input className="field-input" placeholder="YYYY-MM-DD or Not listed" value={postingDate} onChange={(e) => setPostingDate(e.target.value)} />
          </div>
          <div>
            <label className="field-label">Key Requirements (comma-separated)</label>
            <input
              className="field-input"
              placeholder="React.js, Next.js, Python"
              value={requirements}
              onChange={(e) => setRequirements(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label">Notes</label>
            <input className="field-input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-navy" disabled={submitting}>
            {submitting ? 'Validating URL...' : 'Validate & Add'}
          </button>
        </div>
      </form>
    </div>
  );
}
