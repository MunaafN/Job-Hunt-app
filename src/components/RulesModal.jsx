import React, { useState, useEffect } from 'react';
import { X, RefreshCw, ShieldCheck, Trash2, Lock } from 'lucide-react';

export function RulesModal({
  open,
  onClose,
  refreshInfo,
  onRefreshNow,
  onSaveSchedule,
  profile,
  authRequired,
  onClearResume,
  onLogout,
}) {
  const [scheduleTime, setScheduleTime] = useState(refreshInfo?.settings?.schedule_time || '08:00');
  const [timezone, setTimezone] = useState(refreshInfo?.settings?.timezone || 'Asia/Kolkata');
  const [enabled, setEnabled] = useState(Boolean(refreshInfo?.settings?.enabled ?? 1));
  const [saving, setSaving] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    if (refreshInfo?.settings) {
      setScheduleTime(refreshInfo.settings.schedule_time || '08:00');
      setTimezone(refreshInfo.settings.timezone || 'Asia/Kolkata');
      setEnabled(Boolean(refreshInfo.settings.enabled));
    }
  }, [refreshInfo?.settings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    await onSaveSchedule({ scheduleTime, timezone, enabled });
    setSaving(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Search rules and daily refresh">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Search Rules &amp; Daily Refresh</h3>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close rules modal">
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'var(--surface-subtle)', border: '1px solid var(--border)', fontSize: '12.5px' }}>
            <div><strong>Candidate:</strong> {profile?.name} ({profile?.degree}, {profile?.graduation}, CGPA {profile?.cgpa})</div>
            <div style={{ marginTop: '4px' }}><strong>Allowed locations:</strong> {(profile?.preferredLocations || ['Remote (India)', 'Bengaluru']).join(' or ')}</div>
            <div style={{ marginTop: '4px' }}><strong>Scoring:</strong> Location (30) + Eligibility (25) + Skills (25) + Projects/Exp (20)</div>
            <div style={{ marginTop: '4px', color: 'var(--text-secondary)' }}>Applications are never submitted automatically.</div>
          </div>

          <form onSubmit={handleSave} style={{ display: 'grid', gap: '10px' }}>
            <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text)' }}>
              Daily Background Refresh
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              Last refreshed:{' '}
              <span className="mono">
                {refreshInfo?.lastRefreshedAt ? new Date(refreshInfo.lastRefreshedAt).toLocaleString() : 'Not run yet'}
              </span>
              <br />
              Next scheduled: <span className="mono">{refreshInfo?.nextRefresh || '08:00 (Asia/Kolkata)'}</span>
            </div>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div>
                <label className="field-label" htmlFor="rules-time">Time (24h)</label>
                <input
                  id="rules-time"
                  type="time"
                  className="field-input"
                  style={{ width: '120px' }}
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="rules-tz">Timezone</label>
                <select
                  id="rules-tz"
                  className="select-input"
                  style={{ height: '34px' }}
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                >
                  <option value="Asia/Kolkata">Asia/Kolkata</option>
                  <option value="UTC">UTC</option>
                  <option value="America/New_York">America/New_York</option>
                  <option value="Europe/London">Europe/London</option>
                </select>
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', height: '34px', fontSize: '12.5px' }}>
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                Enabled
              </label>
            </div>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'space-between', marginTop: '4px' }}>
              <button
                type="button"
                className="btn"
                onClick={onRefreshNow}
                disabled={refreshInfo?.running}
              >
                <RefreshCw size={13} className={refreshInfo?.running ? 'spin' : ''} />
                <span>{refreshInfo?.running ? 'Refreshing...' : 'Refresh Now'}</span>
              </button>
              <button type="submit" className="btn btn-navy" disabled={saving}>
                {saving ? 'Saving...' : 'Save Schedule'}
              </button>
            </div>
          </form>

          {/* Privacy, Security & Clear Resume */}
          <div style={{ paddingTop: '12px', borderTop: '1px solid var(--border)', display: 'grid', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 600 }}>
              <ShieldCheck size={14} style={{ color: 'var(--emerald)' }} />
              <span>Privacy &amp; Security</span>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Resume and identity fields are encrypted at rest (AES-256-GCM), verified by file signature, served with{' '}
              <span className="mono">no-store</span> headers, and never logged or sent to external job boards.
            </div>

            {!confirmClear ? (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn"
                  style={{ color: 'var(--red)', borderColor: 'var(--red-border)' }}
                  onClick={() => setConfirmClear(true)}
                >
                  <Trash2 size={13} />
                  <span>Clear Resume &amp; Personal Info</span>
                </button>
                {authRequired && (
                  <button type="button" className="btn" onClick={onLogout}>
                    <Lock size={13} />
                    <span>Lock Workspace</span>
                  </button>
                )}
              </div>
            ) : (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  background: 'var(--red-bg)',
                  border: '1px solid var(--red-border)',
                  display: 'grid',
                  gap: '8px',
                }}
              >
                <div style={{ fontSize: '12px', color: 'var(--red)' }}>
                  This permanently clears your uploaded resume, contact details, skills, and personalized cover note drafts.
                </div>
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn" onClick={() => setConfirmClear(false)} disabled={clearing}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ background: 'var(--red)', color: '#fff', borderColor: 'var(--red)' }}
                    disabled={clearing}
                    onClick={async () => {
                      setClearing(true);
                      await onClearResume();
                      setClearing(false);
                      setConfirmClear(false);
                      onClose();
                    }}
                  >
                    {clearing ? 'Clearing...' : 'Confirm Clear'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
