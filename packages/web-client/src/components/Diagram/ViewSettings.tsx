/** What is drawn in the diagram and how: one button that opens the switches. */
import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { useTheme } from '../../store/theme.js';

export interface ViewSwitch { key: string; label: string; detail: string; on: boolean; toggle: () => void }
export interface ViewAction { key: string; label: string; disabled?: boolean; run: () => void }

export default function ViewSettings({ mode, onMode, switches, actions, buttonStyle }: {
  mode: 'nested' | 'tree'; onMode: (mode: 'nested' | 'tree') => void;
  switches: ViewSwitch[]; actions: ViewAction[]; buttonStyle: React.CSSProperties;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const mobile = useIsMobile();
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  const row: React.CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 8, padding: mobile ? '9px 12px' : '5px 12px', color: t.text, fontSize: 12, cursor: 'pointer' };
  const text = (label: string, detail: string) => <span>{label}<span style={{ display: 'block', color: t.textSecondary, fontSize: 11 }}>{detail}</span></span>;
  return (
    <div
      ref={root} style={{ position: 'relative' }}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); button.current?.focus(); } }}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    >
      <button ref={button} type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)} style={buttonStyle}>
        {tr('diagram.settings')} <span aria-hidden="true" style={{ fontSize: 9 }}>{open ? '\u25B2' : '\u25BC'}</span>
      </button>
      {open && (
        <div id={id} role="group" aria-label={tr('diagram.settings')} style={{ ...(mobile ? { position: 'fixed', left: 8, right: 8, bottom: 68, maxHeight: '65vh' } : { position: 'absolute', top: '100%', right: 0, marginTop: 4, width: 270, maxHeight: 420 }), overflowY: 'auto', padding: '6px 0', background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6, boxShadow: t.shadow }}>
          <div role="radiogroup" aria-label={tr('diagram.mode')}>
            {(['nested', 'tree'] as const).map((m) => (
              <label key={m} style={row}>
                <input type="radio" name={`${id}mode`} checked={mode === m} onChange={() => onMode(m)} style={{ marginTop: 2 }} />
                {text(tr(`diagram.mode_${m}_label`), tr(`diagram.mode_${m}_title`))}
              </label>
            ))}
          </div>
          {switches.length > 0 && <div style={{ borderTop: `1px solid ${t.border}`, margin: '4px 0' }} />}
          {switches.map((s) => (
            <label key={s.key} style={row}>
              <input type="checkbox" checked={s.on} onChange={s.toggle} style={{ marginTop: 2 }} />
              {text(s.label, s.detail)}
            </label>
          ))}
          {actions.length > 0 && <div style={{ borderTop: `1px solid ${t.border}`, margin: '4px 0' }} />}
          {actions.map((a) => (
            <button key={a.key} type="button" disabled={a.disabled} onClick={() => { button.current?.focus(); setOpen(false); a.run(); }}
              style={{ ...row, width: '100%', background: 'none', border: 'none', fontFamily: 'inherit', textAlign: 'left', ...(a.disabled ? { color: t.textDim, cursor: 'default' } : {}) }}>{a.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
