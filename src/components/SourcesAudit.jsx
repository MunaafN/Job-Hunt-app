import React, { useState, useEffect } from 'react';
import { RefreshCw } from 'lucide-react';

export function SourcesAudit({ refreshInfo, onRefreshNow, onSaveSchedule }) {
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [scheduleTime, setScheduleTime] = useState(refreshInfo?.settings?.schedule_time || '08:00');
  const [timezone, setTimezone] = useState(refreshInfo?.settings?.timezone || 'Asia/Kolkata');
  const [enabled, setEnabled] = useState(Boolean(refreshInfo?.settings?.enabled ?? 1));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/sources')
      .then((r) => r.json())
      .then((d) => {
        setSources(d.sources || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [refreshInfo?.lastRefreshedAt, refreshInfo?.running]);

  useEffect(() => {
    if (refreshInfo?.settings) {
      setScheduleTime(refreshInfo.settings.schedule_time || '08:00');
      setTimezone(refreshInfo.settings.timezone || 'Asia/Kolkata');
      setEnabled(Boolean(refreshInfo.settings.enabled));
    }
  }, [refreshInfo?.settings]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    await onSaveSchedule({ scheduleTime, timezone, enabled });
    setSaving(false);
  };

  return (
    <div style={{ display: 'grid', gap: '18px' }}>
      {/* Daily Schedule Settings */}
      <form className="table-card" style={{ padding: '18px 20px' }} onSubmit={handleSave}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <h3 className="section-title" style={{ margin: 0 }}>Daily Background Refresh Schedule</h3>
          <span className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            Next: {refreshInfo?.nextRefresh || '08:00 (Asia/Kolkata)'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div>
            <label className="field-label" htmlFor="sched-time">
              Daily Time (24h)
            </label>
            <input
              id="sched-time"
              type="time"
              className="field-input"
              style={{ width: '130px' }}
              value={scheduleTime}
              onChange={(e) => setScheduleTime(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="sched-tz">
              Timezone
            </label>
            <select
              id="sched-tz"
              className="select-input"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
              <option value="UTC">UTC</option>
              <option value="America/New_York">America/New_York</option>
              <option value="Europe/London">Europe/London</option>
            </select>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', height: '34px', fontSize: '13px' }}>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Enabled
          </label>
          <button type="submit" className="btn" disabled={saving}>
            {saving ? 'Saving...' : 'Save Schedule'}
          </button>
          <button
            type="button"
            className="btn btn-navy"
            onClick={onRefreshNow}
            disabled={refreshInfo?.running}
          >
            <RefreshCw size={13} className={refreshInfo?.running ? 'spin' : ''} />
            <span>{refreshInfo?.running ? 'Refreshing...' : 'Refresh Now'}</span>
          </button>
        </div>
      </form>

      {/* Sources Table */}
      <div className="table-card desktop-table-wrap" style={{ display: 'block', overflowX: 'auto' }}>
        <table className="job-table">
          <thead>
            <tr>
              <th>Source</th>
              <th>Last Successful Check</th>
              <th>Recent Failure</th>
              <th>Active</th>
              <th>Closed / Expired</th>
              <th>Unverifiable / Pending</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                  Loading source telemetry...
                </td>
              </tr>
            ) : (
              sources.map((src) => (
                <tr key={src.source_name}>
                  <td>
                    <div className="company-name">{src.source_name}</div>
                    <div className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                      {src.domain}
                    </div>
                  </td>
                  <td className="mono" style={{ fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                    {src.last_success_at ? new Date(src.last_success_at).toLocaleString() : 'Not checked yet'}
                  </td>
                  <td style={{ fontSize: '12px', color: src.last_failure_reason ? 'var(--amber)' : 'var(--text-muted)', maxWidth: '240px' }}>
                    {src.last_failure_reason || 'None'}
                  </td>
                  <td className="mono">{src.activeCount}</td>
                  <td className="mono">{src.closedCount}</td>
                  <td className="mono">{src.unverifiableCount}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Refresh Run History */}
      <div className="table-card" style={{ overflowX: 'auto' }}>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--border)', fontWeight: 600, fontSize: '13px' }}>
          Recent Refresh Runs
        </div>
        <table className="job-table">
          <thead>
            <tr>
              <th>Started</th>
              <th>Trigger</th>
              <th>Status</th>
              <th>Checked</th>
              <th>Closed</th>
              <th>Unverifiable</th>
              <th>Error</th>
            </tr>
          </thead>
          <tbody>
            {(refreshInfo?.runs || []).length === 0 ? (
              <tr>
                <td colSpan={7} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>
                  No refresh runs recorded yet. Click "Refresh Now" to validate all active links.
                </td>
              </tr>
            ) : (
              refreshInfo.runs.map((run) => (
                <tr key={run.id}>
                  <td className="mono" style={{ fontSize: '11.5px' }}>
                    {new Date(run.started_at).toLocaleString()}
                  </td>
                  <td>{run.trigger_type}</td>
                  <td>
                    <span
                      className={`pill ${
                        run.status === 'completed'
                          ? 'pill-emerald'
                          : run.status === 'failed'
                          ? 'pill-red'
                          : 'pill-blue'
                      }`}
                    >
                      {run.status}
                    </span>
                  </td>
                  <td className="mono">{run.jobs_updated}</td>
                  <td className="mono">{run.jobs_closed}</td>
                  <td className="mono">{run.jobs_unverifiable}</td>
                  <td style={{ fontSize: '12px', color: 'var(--red)' }}>{run.error_message || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
