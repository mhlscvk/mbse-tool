import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import type { LockNotification } from '@systemodel/shared-types';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { api } from '../../services/api-client.js';
import { useI18nStore } from '../../store/i18n.js';
import { useTheme } from '../../store/theme.js';
import { formatRelative } from '../../utils/locale.js';
import { pollWhileVisible } from '../../utils/poll.js';
import { iconButton, panelPlace } from './top-bar-styles.js';

export default function NotificationBell() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const navigate = useNavigate();
  const mobile = useIsMobile();
  useI18nStore((s) => s.language); // the times are written anew in the other language
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<LockNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  const load = useCallback(async () => {
    try {
      const latest = await api.notifications.summary();
      setNotifications(latest.notifications);
      setUnread(latest.unread);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    void load();
    return pollWhileVisible(load, 30_000);
  }, [load]);

  const markRead = async (id: string) => {
    try {
      await api.notifications.markRead(id);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      setUnread((prev) => Math.max(0, prev - 1));
    } catch { /* ignore */ }
  };
  const markAllRead = async () => {
    try {
      await api.notifications.markAllRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnread(0);
    } catch { /* ignore */ }
  };

  const name = unread > 0 ? tr('nav.notifications_unread', { count: unread }) : tr('nav.notifications');
  return (
    <div
      ref={root} style={{ position: 'relative', flexShrink: 0 }}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); button.current?.focus(); } }}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    >
      <button ref={button} type="button" aria-expanded={open} aria-label={name} title={name} onClick={() => setOpen((v) => !v)} style={iconButton(t, mobile, open)}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        {unread > 0 && (
          <span aria-hidden="true" style={{ position: 'absolute', top: -3, right: -5, background: t.error, color: '#fff', fontSize: 9, fontWeight: 700, borderRadius: 8, minWidth: 16, height: 16, boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div role="region" aria-label={tr('nav.notifications')} style={{ ...panelPlace(t, mobile), ...(mobile ? {} : { width: 340, maxHeight: 400 }) }}>
          <div style={{ padding: '6px 12px', color: t.textMuted, fontSize: 11, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{tr('nav.notifications')}</span>
            {unread > 0 && (
              <button type="button" onClick={markAllRead} style={{ background: 'none', border: 'none', color: t.info, fontSize: 11, cursor: 'pointer', padding: '4px 0' }}>{tr('nav.mark_all_read')}</button>
            )}
          </div>
          {notifications.length === 0 && <div style={{ padding: '16px 12px', color: t.textDim, fontSize: 12, textAlign: 'center' }}>{tr('nav.notifications_none')}</div>}
          {notifications.map((n) => {
            const rest = n.read ? 'transparent' : 'rgba(59,130,246,0.05)';
            return (
              <button
                key={n.id} type="button"
                onClick={() => {
                  if (!n.read) void markRead(n.id);
                  navigate(`/projects/${n.projectId}/files/${n.fileId}`);
                  setOpen(false);
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = t.bgHover; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = rest; }}
                style={{ display: 'block', width: '100%', padding: '8px 12px', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', background: rest, border: 'none', borderLeft: `3px solid ${n.read ? 'transparent' : t.info}` }}
              >
                <span style={{ display: 'block', fontSize: 12, color: t.text, marginBottom: 2 }}>
                  <Trans i18nKey="nav.lock_request_text" values={{ requester: n.requester?.name ?? tr('nav.someone'), element: n.elementName }} components={{ 1: <strong />, 2: <strong /> }} />
                </span>
                <span style={{ display: 'block', fontSize: 11, color: t.textMuted }}>{n.projectName} / {n.fileName}</span>
                <span style={{ display: 'block', fontSize: 11, color: t.textDim, marginTop: 2 }}>{formatRelative(new Date(n.createdAt).getTime())}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
