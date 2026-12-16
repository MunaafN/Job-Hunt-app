import React from 'react';
import {
  Briefcase,
  FileText,
  Bookmark,
  MessageSquare,
  User,
  Settings,
  Globe,
  Ban,
  Sparkles,
} from 'lucide-react';

export function Sidebar({
  activeTab,
  setActiveTab,
  counts,
  profile,
  mobileOpen,
  onCloseMobile,
  onOpenSettings,
}) {
  const navItems = [
    { id: 'jobs', label: 'Jobs', icon: Briefcase },
    { id: 'twitter', label: 'Twitter Jobs', icon: MessageSquare, badge: counts.twitter },
    { id: 'applications', label: 'Applications', icon: FileText, badge: counts.applied },
    { id: 'saved', label: 'Saved', icon: Bookmark, badge: counts.saved },
    { id: 'excluded', label: 'Excluded', icon: Ban, badge: counts.excluded },
    { id: 'sources', label: 'Sources', icon: Globe },
    { id: 'profile', label: 'Resume', icon: User },
  ];

  const initials = (profile?.name || 'Munaaf Qazi')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  return (
    <>
      {mobileOpen && <div className="sidebar-overlay" onClick={onCloseMobile} aria-hidden="true" />}
      <aside className={`sidebar ${mobileOpen ? 'mobile-open' : ''}`} aria-label="Sidebar navigation">
        <div className="brand-row">
          <div className="brand-logo" aria-hidden="true">
            <Sparkles size={14} />
          </div>
          <span className="brand-title">Job Hunt</span>
        </div>

        <nav className="nav-stack">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-btn ${isActive ? 'active' : ''}`}
                onClick={() => {
                  setActiveTab(item.id);
                  if (onCloseMobile) onCloseMobile();
                }}
                aria-current={isActive ? 'page' : undefined}
              >
                <span className="nav-btn-left">
                  <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {typeof item.badge === 'number' && <span className="nav-badge">{item.badge}</span>}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <button
            type="button"
            className="nav-btn"
            onClick={() => {
              onOpenSettings();
              if (onCloseMobile) onCloseMobile();
            }}
          >
            <span className="nav-btn-left">
              <Settings size={15} strokeWidth={1.8} aria-hidden="true" />
              <span>Settings</span>
            </span>
          </button>

          <div className="user-row">
            <div className="user-avatar" aria-hidden="true">
              {initials}
            </div>
            <span className="user-name">{profile?.name || 'Munaaf Qazi'}</span>
          </div>
        </div>
      </aside>
    </>
  );
}
