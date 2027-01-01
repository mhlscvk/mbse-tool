/** A button that opens a list with a search box: type to narrow it, arrows and Enter to choose, Escape to close. */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { useTheme } from '../store/theme.js';

export interface SearchOption {
  id: string;
  name: string;
  /** Small text beside the name, also searched. */
  short?: string;
  /** A sentence under the name. */
  detail?: string;
  /** How deep it lies under the options before it. */
  depth?: number;
}

interface Props {
  /** What is chosen here, for screen readers and the list. */
  label: string;
  children: React.ReactNode;
  /** The label also stands before what is chosen. */
  showLabel?: boolean;
  buttonStyle?: React.CSSProperties;
  /** null: still loading. */
  options: SearchOption[] | null;
  value?: string;
  error?: string;
  onOpen?: () => void;
  onChoose: (id: string) => void;
}

const WIDTH = 340;
const MARGIN = 8;
// Without the language, I, İ and ı would not find each other
export const plain = (s: string) => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '');

export default function SearchList({ label, children, showLabel, buttonStyle, options, value, error, onOpen, onChoose }: Props) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const mobile = useIsMobile();
  const id = useId();
  const [place, setPlace] = useState<React.CSSProperties | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string>();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const open = place !== null;

  const found = (options ?? []).filter((o) => plain(`${o.name} ${o.short ?? ''}`).includes(plain(query.trim())));
  const at = Math.max(0, found.findIndex((o) => o.id === (active ?? value)));

  const show = () => {
    const box = button.current!.getBoundingClientRect();
    const width = Math.min(WIDTH, window.innerWidth - 2 * MARGIN);
    setPlace({ top: box.bottom + 4, width, left: Math.max(MARGIN, Math.min(box.left, window.innerWidth - width - MARGIN)), maxHeight: Math.max(160, window.innerHeight - box.bottom - 4 - MARGIN) });
    setQuery('');
    setActive(undefined);
    onOpen?.();
  };
  const close = (focus = true) => { if (focus) button.current?.focus(); setPlace(null); };

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) close(false);
    };
    const away = () => { if (window.innerWidth !== width) close(false); }; // a phone's keyboard changes the height only
    const width = window.innerWidth;
    document.addEventListener('mousedown', outside);
    window.addEventListener('resize', away);
    return () => { document.removeEventListener('mousedown', outside); window.removeEventListener('resize', away); };
  }, [open]);

  useLayoutEffect(() => {
    if (open) panel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [open, at, found.length]);

  const choose = (option: SearchOption | undefined) => { if (option) { close(); onChoose(option.id); } };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') setActive(found[(at + 1) % found.length]?.id);
    else if (e.key === 'ArrowUp') setActive(found[(at - 1 + found.length) % found.length]?.id);
    else if (e.key === 'Enter') choose(found[at]);
    else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') { close(); return; }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <>
      <button
        ref={button} type="button" aria-haspopup="listbox" aria-expanded={open} title={label}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); show(); } }}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, cursor: 'pointer', fontFamily: 'inherit', ...buttonStyle }}
      >
        <span style={showLabel ? { fontWeight: 400 } : { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>{label}: </span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{children}</span>
        <span aria-hidden="true" style={{ fontSize: 9, flexShrink: 0 }}>{open ? '\u25B2' : '\u25BC'}</span>
      </button>
      {open && createPortal(
        <div ref={panel} onKeyDown={onKeyDown} style={{ position: 'fixed', zIndex: 9999, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6, boxShadow: t.shadow, ...place }}>
          <input
            autoFocus role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls={`${id}list`} aria-label={label}
            aria-activedescendant={found[at] ? `${id}${found[at].id}` : undefined}
            value={query} placeholder={tr('common.search')} autoComplete="off" spellCheck={false}
            onChange={(e) => { setQuery(e.target.value); setActive(''); }}
            style={{ margin: 8, padding: '7px 10px', fontSize: mobile ? 16 : 13, background: t.bgInput, color: t.text, border: `1px solid ${t.border}`, borderRadius: 4, flexShrink: 0 }}
          />
          <div id={`${id}list`} role="listbox" aria-label={label} aria-busy={!options && !error} style={{ overflowY: 'auto', paddingBottom: 4 }}>
            {found.map((o, i) => (
              <div
                key={o.id} id={`${id}${o.id}`} role="option" aria-selected={i === at} aria-current={o.id === value ? 'true' : undefined}
                onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o)} onMouseMove={() => setActive(o.id)}
                style={{ padding: '6px 14px', paddingLeft: 14 + (query ? 0 : (o.depth ?? 0) * 16), minHeight: mobile ? 32 : undefined, cursor: 'pointer', color: t.text, fontSize: 13, background: i === at ? t.bgHover : 'transparent', fontWeight: o.id === value ? 600 : 400 }}
              >
                <span style={{ overflowWrap: 'anywhere' }}>{o.name}</span>
                {o.short && <span style={{ color: t.textMuted, fontSize: 11, marginLeft: 8, fontWeight: 400 }}>{o.short}</span>}
                {o.detail && <span style={{ display: 'block', color: t.textSecondary, fontSize: 12, fontWeight: 400, marginTop: 1 }}>{o.detail}</span>}
              </div>
            ))}
          </div>
          <div role="status" style={{ padding: found.length ? 0 : '4px 14px 12px', color: error ? t.error : t.textSecondary, fontSize: 12 }}>
            {error || (!options ? tr('common.loading') : found.length === 0 ? tr('common.nothing_found') : '')}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
