import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Startup } from '@systemodel/shared-types';
import { useTheme } from '../../store/theme.js';

/** Asks for the name of a new project and, for members of an enterprise, whose it is. `create` rejects: it stays open and says why. */
export default function NewProjectDialog({ startups, create, onClose }: {
  startups: Startup[];
  create: (name: string, startupId?: string) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [name, setName] = useState('');
  const [owner, setOwner] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLFormElement>(null);

  const opener = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => () => opener.current?.focus(), []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await create(name.trim(), owner || undefined);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('projects.err_create_project'));
      setBusy(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { onClose(); return; }
    if (e.key !== 'Tab') return;
    const all = Array.from(box.current!.querySelectorAll<HTMLElement>('input, select, button:not(:disabled)'));
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement !== edge) return;
    e.preventDefault();
    (e.shiftKey ? all[all.length - 1] : all[0]).focus();
  };

  const field: React.CSSProperties = { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '8px 10px', background: t.bgInput, border: `1px solid ${t.border}`, borderRadius: 4, color: t.text, fontSize: 13 };
  const button: React.CSSProperties = { padding: '8px 14px', fontSize: 13, borderRadius: 4, cursor: 'pointer', border: `1px solid ${t.btnBorder}`, background: t.btnBg, color: t.text };
  return (
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 10000, background: t.bgOverlay, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <form ref={box} role="dialog" aria-modal="true" aria-label={tr('projects.new_project')} onSubmit={submit} onKeyDown={onKeyDown}
        style={{ width: 380, maxWidth: '90vw', boxSizing: 'border-box', padding: 20, background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6, boxShadow: t.shadow, color: t.text, fontSize: 13 }}>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 14 }}>{tr('projects.new_project')}</div>
        <label>{tr('projects.new_placeholder')}<input autoFocus value={name} onChange={(e) => setName(e.target.value)} disabled={busy} style={field} /></label>
        {startups.length > 0 && (
          <label style={{ display: 'block', marginTop: 12 }}>{tr('projects.new_owner')}
            <select value={owner} onChange={(e) => setOwner(e.target.value)} disabled={busy} style={field}>
              <option value="">{tr('projects.personal_option')}</option>
              {startups.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        {error && <div role="alert" style={{ marginTop: 12, color: t.error, fontSize: 12 }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
          <button type="button" onClick={onClose} style={button}>{tr('common.cancel')}</button>
          <button type="submit" disabled={busy || !name.trim()} style={{ ...button, border: 'none', color: '#fff', background: busy || !name.trim() ? t.btnDisabled : t.accent }}>{tr('projects.create')}</button>
        </div>
      </form>
    </div>
  );
}
