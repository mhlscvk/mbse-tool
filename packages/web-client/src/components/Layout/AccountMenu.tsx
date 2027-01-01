/** The account menu of the top bar: who is signed in, the last files, the other pages, the language and signing out. */
import React, { useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LANGUAGE_LABEL_KEYS, useChooseLanguage } from '../../hooks/useChooseLanguage.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { SUPPORTED_LANGUAGES } from '../../i18n/index.js';
import { useI18nStore } from '../../store/i18n.js';
import { useRecentFilesStore } from '../../store/recent-files.js';
import { useTheme } from '../../store/theme.js';
import { iconButton, panelPlace } from './top-bar-styles.js';

const RECENT_SHOWN = 5;
const PAGES = [['/projects', 'nav.projects'], ['/training', 'nav.training'], ['/settings', 'nav.settings']] as const;

export default function AccountMenu({ user, onSignOut }: { user: { name?: string; email: string }; onSignOut: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const mobile = useIsMobile();
  const language = useI18nStore((s) => s.language);
  const chooseLanguage = useChooseLanguage();
  const recent = useRecentFilesStore((s) => s.entries).slice(0, RECENT_SHOWN);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  const items = () => Array.from(root.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
  const close = () => { button.current?.focus(); setOpen(false); };

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus({ preventScroll: true });
    const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key !== 'ArrowDown') return;
      setOpen(true);
    } else if (e.key === 'Tab') {
      close(); // and on from the button, as the browser does
      return;
    } else if (e.key === 'Escape') {
      close();
    } else {
      const all = items();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? all.length - 1 : at - 1, Home: 0, End: all.length - 1 }[e.key];
      if (next === undefined) return;
      all[(next + all.length) % all.length]?.focus();
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const choose = (action: () => void) => () => { close(); action(); };
  const item = (key: string, label: React.ReactNode, action: () => void, more: React.ButtonHTMLAttributes<HTMLButtonElement> = {}) => (
    <button
      key={key} type="button" role="menuitem" tabIndex={-1} onClick={choose(action)} {...more}
      onMouseEnter={(e) => e.currentTarget.focus({ preventScroll: true })}
      onFocus={(e) => { e.currentTarget.style.background = t.bgHover; }}
      onBlur={(e) => { e.currentTarget.style.background = 'transparent'; }}
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, width: '100%', minHeight: mobile ? 44 : 34, padding: '6px 14px', background: 'transparent', border: 'none', color: t.text, fontSize: 13, fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer' }}
    >{label}</button>
  );
  const line = <div role="separator" style={{ borderTop: `1px solid ${t.border}`, margin: '4px 0' }} />;
  const heading = (key: string, text: string) => <div id={`${id}${key}`} style={{ padding: '6px 14px 2px', color: t.textMuted, fontSize: 11 }}>{text}</div>;
  const cut: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

  return (
    <div ref={root} onKeyDown={onKeyDown} style={{ position: 'relative', flexShrink: 0 }}>
      <button
        ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? `${id}menu` : undefined}
        aria-label={tr('nav.account_menu')} title={tr('nav.account_menu')} onClick={() => setOpen((v) => !v)}
        style={{ ...iconButton(t, mobile, open), borderRadius: '50%', fontSize: 13, fontWeight: 600 }}
      >{(user.name?.trim() || user.email).charAt(0).toLocaleUpperCase(language)}</button>
      {open && (
        <div id={`${id}menu`} role="menu" aria-label={tr('nav.account_menu')} style={{ ...panelPlace(t, mobile), ...(mobile ? {} : { width: 280 }) }}>
          <div style={{ padding: '8px 14px', borderBottom: `1px solid ${t.border}`, marginBottom: 4 }}>
            {user.name && <div style={{ ...cut, color: t.text, fontSize: 13, fontWeight: 600 }}>{user.name}</div>}
            <div style={{ ...cut, color: t.textSecondary, fontSize: 12 }}>{user.email}</div>
          </div>
          {PAGES.filter(([path]) => path !== pathname).map(([path, key]) => item(path, tr(key), () => navigate(path)))}
          {recent.length > 0 && (
            <div role="group" aria-labelledby={`${id}recent`}>
              {line}
              {heading('recent', tr('nav.recent'))}
              {recent.map((f) => item(f.fileId, (
                <>
                  <span style={{ ...cut, flexShrink: 1 }}>{f.fileName}</span>
                  <span style={{ ...cut, color: t.textMuted, fontSize: 11, maxWidth: '50%' }}>{f.projectName}</span>
                </>
              ), () => navigate(`/projects/${f.projectId}/files/${f.fileId}`)))}
            </div>
          )}
          <div role="group" aria-labelledby={`${id}language`}>
            {line}
            {heading('language', tr('nav.language_switcher_label'))}
            {SUPPORTED_LANGUAGES.map((lang) => item(lang, (
              <><span>{tr(LANGUAGE_LABEL_KEYS[lang])}</span>{lang === language && <span aria-hidden="true" style={{ color: t.success }}>✓</span>}</>
            ), () => chooseLanguage(lang), { role: 'menuitemradio', 'aria-checked': lang === language, lang }))}
          </div>
          {line}
          {item('sign-out', tr('nav.logout'), onSignOut)}
        </div>
      )}
    </div>
  );
}
