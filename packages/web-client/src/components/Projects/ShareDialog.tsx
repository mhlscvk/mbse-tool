import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../services/api-client.js';
import { useTheme } from '../../store/theme.js';
import { confirmDialog } from '../ConfirmDialog.js';
import type { Project, ProjectShare, ProjectShareRole } from '@systemodel/shared-types';

/**
 * Owner's share dialog for a personal project: invite by e-mail with an access
 * level, see who has accepted, confirm them, change a level, remove a share.
 * An invitation opens the project only after the invited person accepts it
 * from their own verified account and the owner then confirms that account,
 * so a mistyped address shares nothing.
 */
export default function ShareDialog({ project, onClose, onChanged }: {
  project: Project;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [shares, setShares] = useState<ProjectShare[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ProjectShareRole>('VIEWER');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    try {
      setShares(await api.projects.shares.list(project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_load'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [project.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    if (!address || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.projects.shares.create(project.id, address, role);
      setEmail('');
      setNotice(tr('share.invite_sent', { email: address.toLowerCase() }));
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_invite'));
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (share: ProjectShare, next: ProjectShareRole) => {
    setError('');
    try {
      const updated = await api.projects.shares.updateRole(project.id, share.id, next);
      setShares((prev) => prev.map((s) => (s.id === share.id ? updated : s)));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_update'));
    }
  };

  const confirmShare = async (share: ProjectShare) => {
    setError('');
    try {
      const updated = await api.projects.shares.confirm(project.id, share.id);
      setShares((prev) => prev.map((s) => (s.id === share.id ? updated : s)));
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_confirm'));
    }
  };

  const revoke = async (share: ProjectShare) => {
    if (!(await confirmDialog({ message: tr('share.confirm_remove', { email: share.email }), danger: true }))) return;
    setError('');
    try {
      await api.projects.shares.revoke(project.id, share.id);
      setShares((prev) => prev.filter((s) => s.id !== share.id));
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('share.err_remove'));
    }
  };

  const statusLabel = (s: ProjectShare) =>
    s.status === 'ACCEPTED' ? tr('share.status_accepted')
      : s.status === 'AWAITING_OWNER' ? tr('share.status_awaiting_owner')
        : s.expired ? tr('share.status_expired')
          : tr('share.status_pending');
  const statusColor = (s: ProjectShare) =>
    s.status === 'ACCEPTED' ? t.success : s.status === 'AWAITING_OWNER' ? t.info : s.expired ? t.error : t.warning;

  const input: React.CSSProperties = {
    background: t.bgInput, border: `1px solid ${t.border}`, borderRadius: 4,
    padding: '6px 8px', color: t.text, fontSize: 12, outline: 'none',
  };

  return (
    <div
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 10000, background: t.bgOverlay, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <div
        role="dialog"
        aria-label={tr('share.title', { name: project.name })}
        style={{ width: 480, maxWidth: '90vw', maxHeight: '80vh', overflowY: 'auto', background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6, boxShadow: t.shadow, padding: 20 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <div style={{ color: t.text, fontSize: 14, fontWeight: 600 }}>{tr('share.title', { name: project.name })}</div>
          <button onClick={onClose} aria-label={tr('share.close')} style={{ background: 'transparent', border: 'none', color: t.textSecondary, fontSize: 16, cursor: 'pointer' }}>&times;</button>
        </div>

        <form onSubmit={invite} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={tr('share.email_placeholder')}
            disabled={busy}
            autoFocus
            maxLength={254}
            style={{ ...input, flex: 1, minWidth: 180 }}
          />
          <select value={role} onChange={(e) => setRole(e.target.value as ProjectShareRole)} disabled={busy} style={input}>
            <option value="VIEWER">{tr('share.role_viewer')}</option>
            <option value="EDITOR">{tr('share.role_editor')}</option>
          </select>
          <button
            type="submit"
            disabled={busy || !email.trim()}
            style={{ background: busy || !email.trim() ? t.btnDisabled : t.accent, color: '#fff', border: 'none', borderRadius: 4, padding: '6px 12px', cursor: busy ? 'not-allowed' : 'pointer', fontSize: 12 }}
          >
            {busy ? '...' : tr('share.invite_button')}
          </button>
        </form>
        <div style={{ color: t.textMuted, fontSize: 11, marginTop: 8, lineHeight: 1.5 }}>
          {tr('share.explain')}
        </div>
        <div style={{ color: t.textMuted, fontSize: 11, marginTop: 4, lineHeight: 1.5 }}>
          {role === 'VIEWER' ? tr('share.role_viewer_hint') : tr('share.role_editor_hint')}
        </div>
        {notice && <div style={{ marginTop: 8, color: t.success, fontSize: 12 }}>{notice}</div>}
        {error && <div style={{ marginTop: 8, color: t.error, fontSize: 12, wordBreak: 'break-word' }}>{error}</div>}

        <div style={{ marginTop: 16, color: t.textSecondary, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 }}>
          {tr('share.people_header')}
        </div>
        {loading ? (
          <div style={{ padding: '8px 0', color: t.textMuted, fontSize: 12 }}>{tr('projects.loading')}</div>
        ) : shares.length === 0 ? (
          <div style={{ padding: '8px 0', color: t.textMuted, fontSize: 12 }}>{tr('share.none')}</div>
        ) : (
          shares.map((s) => (
            <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: `1px solid ${t.borderLight}` }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ color: t.text, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.userName ? `${s.userName} · ${s.email}` : s.email}
                </div>
                <div style={{ color: statusColor(s), fontSize: 11 }}>{statusLabel(s)}</div>
              </div>
              {s.status === 'AWAITING_OWNER' && (
                <button
                  onClick={() => confirmShare(s)}
                  style={{ background: t.accent, color: '#fff', border: 'none', borderRadius: 4, padding: '3px 8px', fontSize: 11, cursor: 'pointer' }}
                >
                  {tr('share.confirm')}
                </button>
              )}
              <select
                value={s.role}
                onChange={(e) => changeRole(s, e.target.value as ProjectShareRole)}
                aria-label={tr('share.role_label')}
                style={{ ...input, padding: '3px 6px', fontSize: 11 }}
              >
                <option value="VIEWER">{tr('share.role_viewer')}</option>
                <option value="EDITOR">{tr('share.role_editor')}</option>
              </select>
              <button
                onClick={() => revoke(s)}
                style={{ background: 'transparent', border: `1px solid ${t.btnBorder}`, borderRadius: 4, padding: '3px 8px', color: t.error, fontSize: 11, cursor: 'pointer' }}
              >
                {tr('share.remove')}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
