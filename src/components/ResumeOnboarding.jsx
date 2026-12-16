import React, { useState } from 'react';
import { Upload, ShieldCheck, ArrowRight, AlertCircle, Sparkles } from 'lucide-react';

export function ResumeOnboarding({ initialProfile, onCompleted }) {
  const [uploading, setUploading] = useState(false);
  const [savingManual, setSavingManual] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState(initialProfile?.name || '');
  const [graduation, setGraduation] = useState(initialProfile?.graduation || '2027');
  const [locations, setLocations] = useState(
    (initialProfile?.preferredLocations || ['Remote (India)', 'Bengaluru']).join(', ')
  );
  const [skillsLine, setSkillsLine] = useState('React.js, Next.js, JavaScript, Python, Node.js');

  const handleFileUpload = async (file) => {
    if (!file) return;
    setError('');
    setUploading(true);
    const fd = new FormData();
    fd.append('resume', file);

    try {
      const res = await fetch('/api/resume/upload', { method: 'POST', body: fd });
      const raw = await res.text();
      let data = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        data = { error: `Server returned HTTP ${res.status}. Please check file size (max 4 MB) and server logs.` };
      }
      if (!res.ok) {
        setError(data.error || `Upload failed (HTTP ${res.status}).`);
      } else {
        onCompleted(data);
      }
    } catch (err) {
      setError(`Network error while uploading resume: ${err?.message || 'Could not reach server.'}`);
    } finally {
      setUploading(false);
    }
  };

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSavingManual(true);
    const profile = {
      ...(initialProfile || {}),
      name: name.trim() || 'Candidate',
      graduation: graduation.trim() || '2027',
      preferredLocations: locations
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      skills: {
        Core: skillsLine
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      },
    };
    try {
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile, rerunMatching: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to save profile.');
      } else {
        onCompleted(data);
      }
    } catch {
      setError('Network error while saving profile.');
    } finally {
      setSavingManual(false);
    }
  };

  const handleSkip = async () => {
    setError('');
    try {
      const res = await fetch('/api/profile/onboarding-skip', { method: 'POST' });
      if (res.ok) {
        onCompleted({ onboardingCompleted: true });
      }
    } catch {
      setError('Could not skip onboarding.');
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg)', padding: '20px' }}>
      <div
        style={{
          width: 'min(520px, 100%)',
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: '12px',
          padding: '28px',
          display: 'grid',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div className="brand-logo" aria-hidden="true">
            <Sparkles size={14} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '18px', fontWeight: 700, letterSpacing: '-0.02em' }}>
              Set Up Your Resume
            </h1>
            <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
              First-time setup — upload once to personalize job matching and cover notes.
            </div>
          </div>
        </div>

        {error && (
          <div className="status-banner error" style={{ margin: 0 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <AlertCircle size={14} />
              {error}
            </span>
          </div>
        )}

        <label
          style={{
            border: '1.5px dashed var(--border-strong)',
            borderRadius: '10px',
            padding: '26px 18px',
            textAlign: 'center',
            background: 'var(--surface-subtle)',
            cursor: uploading ? 'not-allowed' : 'pointer',
            display: 'grid',
            gap: '8px',
            justifyItems: 'center',
          }}
        >
          <Upload size={22} style={{ color: 'var(--navy)' }} />
          <div style={{ fontWeight: 600, fontSize: '13.5px' }}>
            {uploading ? 'Extracting & encrypting resume...' : 'Drop or choose your Resume (PDF or DOCX)'}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            Max 5 MB · Verified by file signature · Parsed in memory
          </div>
          <input
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            style={{ display: 'none' }}
            disabled={uploading}
            onChange={(e) => handleFileUpload(e.target.files?.[0])}
          />
        </label>

        {showManual && (
          <form onSubmit={handleManualSubmit} style={{ display: 'grid', gap: '10px', paddingTop: '4px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label className="field-label">Your Name</label>
                <input className="field-input" value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div>
                <label className="field-label">Graduation Year</label>
                <input className="field-input" value={graduation} onChange={(e) => setGraduation(e.target.value)} />
              </div>
            </div>
            <div>
              <label className="field-label">Preferred Locations</label>
              <input className="field-input" value={locations} onChange={(e) => setLocations(e.target.value)} />
            </div>
            <div>
              <label className="field-label">Key Skills (comma-separated)</label>
              <input className="field-input" value={skillsLine} onChange={(e) => setSkillsLine(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-navy" style={{ justifyContent: 'center' }} disabled={savingManual}>
              {savingManual ? 'Saving & Scoring...' : 'Save Profile & Continue'}
            </button>
          </form>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={() => setShowManual((v) => !v)}>
            {showManual ? 'Hide manual form' : 'Enter details manually'}
          </button>
          <button type="button" className="btn btn-navy" onClick={handleSkip}>
            <span>Continue to Workspace</span>
            <ArrowRight size={13} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: 'var(--text-muted)' }}>
          <ShieldCheck size={14} style={{ color: 'var(--emerald)', flexShrink: 0 }} />
          <span>
            Encrypted at rest (AES-256-GCM). You can update or clear your resume anytime in Settings or Resume.
          </span>
        </div>
      </div>
    </div>
  );
}
