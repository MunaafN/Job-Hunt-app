import React, { useState, useEffect } from 'react';
import { Upload, Save, CheckCircle2, AlertCircle, Trash2 } from 'lucide-react';

export function ProfileView({ profileData, onProfileUpdated, onClearResume }) {
  const [form, setForm] = useState(profileData?.profile || {});
  const [skillsText, setSkillsText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (profileData?.profile) {
      setForm(profileData.profile);
      const flat = Object.entries(profileData.profile.skills || {})
        .map(([k, v]) => `${k}: ${(v || []).join(', ')}`)
        .join('\n');
      setSkillsText(flat);
    }
  }, [profileData]);

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFeedback(null);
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
        setFeedback({ type: 'error', text: data.error || `Resume upload failed (HTTP ${res.status}).` });
      } else {
        setFeedback({
          type: 'success',
          text: `Processed "${data.resumeFilename}" and re-scored all jobs against your updated profile.`,
        });
        onProfileUpdated(data);
      }
    } catch (err) {
      setFeedback({ type: 'error', text: `Network error while uploading resume: ${err?.message || 'Could not reach server.'}` });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    const parsedSkills = {};
    for (const line of skillsText.split('\n')) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const cat = line.slice(0, idx).trim();
      const items = line
        .slice(idx + 1)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (cat && items.length > 0) parsedSkills[cat] = items;
    }

    const updatedProfile = {
      ...form,
      skills: Object.keys(parsedSkills).length > 0 ? parsedSkills : form.skills,
    };

    try {
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: updatedProfile, rerunMatching: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Failed to save profile.' });
      } else {
        setFeedback({ type: 'success', text: 'Profile saved and job match scores recalculated.' });
        onProfileUpdated(data);
      }
    } catch {
      setFeedback({ type: 'error', text: 'Network error while saving profile.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: '16px', maxWidth: '880px' }}>
      {feedback && (
        <div className={`status-banner ${feedback.type}`} role="status">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            {feedback.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
            {feedback.text}
          </span>
        </div>
      )}

      {/* Resume Upload Card */}
      <div className="table-card" style={{ padding: '18px 20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <h3 className="section-title" style={{ margin: 0 }}>Resume Upload (PDF or DOCX, max 5 MB)</h3>
          <span className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            Last processed:{' '}
            {profileData?.resumeProcessedAt
              ? new Date(profileData.resumeProcessedAt).toLocaleString()
              : 'Initial profile'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
            Current source: <strong>{profileData?.resumeFilename || 'Supplied Resume'}</strong> ({profileData?.resumeSource || 'supplied'}).
            <br />
            Resume text is parsed privately on your local server and is never logged or sent to job boards.
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {profileData?.resumeSource !== 'cleared' && (
              <button
                type="button"
                className="btn"
                style={{ color: 'var(--red)', borderColor: 'var(--red-border)' }}
                onClick={async () => {
                  await onClearResume();
                  setFeedback({ type: 'success', text: 'Resume and personal information cleared.' });
                }}
              >
                <Trash2 size={13} />
                <span>Clear Resume</span>
              </button>
            )}
            <label className="btn btn-navy" style={{ cursor: uploading ? 'not-allowed' : 'pointer' }}>
              <Upload size={14} />
              <span>{uploading ? 'Extracting text...' : 'Upload PDF / DOCX'}</span>
              <input
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                style={{ display: 'none' }}
                onChange={handleFileUpload}
                disabled={uploading}
              />
            </label>
          </div>
        </div>
      </div>

      {/* Editable Profile Form */}
      <form className="table-card" style={{ padding: '18px 20px', display: 'grid', gap: '12px' }} onSubmit={handleSaveProfile}>
        <h3 className="section-title" style={{ margin: 0 }}>Extracted &amp; Editable Candidate Profile</h3>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
          <div>
            <label className="field-label">Full Name</label>
            <input className="field-input" value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className="field-label">Degree</label>
            <input className="field-input" value={form.degree || ''} onChange={(e) => setForm({ ...form, degree: e.target.value })} />
          </div>
          <div>
            <label className="field-label">Graduation Year</label>
            <input className="field-input" value={form.graduation || ''} onChange={(e) => setForm({ ...form, graduation: e.target.value })} />
          </div>
          <div>
            <label className="field-label">CGPA</label>
            <input className="field-input" value={form.cgpa || ''} onChange={(e) => setForm({ ...form, cgpa: e.target.value })} />
          </div>
          <div>
            <label className="field-label">Preferred Locations (comma-separated)</label>
            <input
              className="field-input"
              value={(form.preferredLocations || []).join(', ')}
              onChange={(e) =>
                setForm({
                  ...form,
                  preferredLocations: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
            />
          </div>
          <div>
            <label className="field-label">Email</label>
            <input className="field-input" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
        </div>

        <div>
          <label className="field-label">Skills by Category (Category: skill1, skill2)</label>
          <textarea
            className="draft-textarea"
            style={{ minHeight: '130px', fontFamily: 'var(--font-mono)', fontSize: '12px' }}
            value={skillsText}
            onChange={(e) => setSkillsText(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-navy" disabled={saving}>
            <Save size={14} />
            <span>{saving ? 'Saving & Re-scoring...' : 'Save Profile & Rerun Matching'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
