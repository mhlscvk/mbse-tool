/**
 * The top bar of every page, in one line also on phones: the logo, where the user is (project, then file or page), the
 * page's main button, the bell and the account menu. Signed out: signing in, an account and the language instead of the last two.
 */
import React, { useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../store/auth.js';
import { useTheme } from '../../store/theme.js';
import { clearEditorTexts, hasDrafts } from '../../utils/editor-texts.js';
import { confirmDialog } from '../ConfirmDialog.js';
import LanguageSwitcher from '../LanguageSwitcher.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import AccountMenu from './AccountMenu.js';
import ProjectPicker from './ProjectPicker.js';
import NotificationBell from './NotificationBell.js';

interface HeaderProps {
  /** The open project; its name opens the list of projects, on every page. */
  project?: { id?: string; name?: string };
  /** Asked before another project is opened; false: stay. */
  beforeLeave?: () => Promise<boolean>;
  title?: string;
  titleExtra?: React.ReactNode;
  /** Next to the main button, e.g. whether the file is saved. */
  status?: React.ReactNode;
  showSave?: boolean;
  onSave?: () => void;
  saving?: boolean;
  /** Asked before signing out; false: stay. */
  beforeSignOut?: () => Promise<boolean>;
}

export default function Header({ project, beforeLeave, title, titleExtra, status, showSave, onSave, saving, beforeSignOut }: HeaderProps) {
  const { user, clearAuth } = useAuthStore();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const t = useTheme();
  const { t: tr } = useTranslation();
  const mobile = useIsMobile();

  const signingOut = useRef(false);
  const signOut = async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    try {
      if (beforeSignOut && !(await beforeSignOut())) return;
      if (hasDrafts() && !(await confirmDialog({ message: tr('nav.confirm_sign_out_drafts'), danger: true }))) return;
    } finally { signingOut.current = false; }
    clearEditorTexts();
    clearAuth();
    navigate('/login');
  };

  const next = `next=${encodeURIComponent(pathname + search)}`;
  const entry = (main: boolean): React.CSSProperties => ({
    padding: mobile ? '8px 10px' : '5px 12px', borderRadius: 4, fontSize: 13, textDecoration: 'none', whiteSpace: 'nowrap', flexShrink: 0,
    border: `1px solid ${main ? t.accent : t.border}`, background: main ? t.accent : 'transparent', color: main ? '#fff' : t.text,
  });

  return (
    <header style={{
      height: 48, padding: mobile ? '0 8px' : '0 12px', gap: mobile ? 6 : 12, boxSizing: 'border-box', flexShrink: 0,
      display: 'flex', alignItems: 'center', background: t.bgSecondary, borderBottom: `1px solid ${t.border}`,
    }}>
      <Link
        to={user ? '/projects' : '/'} aria-label="SysteModel"
        style={{ fontWeight: 700, color: '#A0522D', fontSize: 18, fontFamily: 'Georgia, "Times New Roman", serif', fontStyle: 'italic', textDecoration: 'none', flexShrink: 0 }}
      >{mobile ? 'SM' : 'SysteModel'}</Link>
      {/* On phones the project stands over the file or page: two rows of 24px */}
      <div style={{ display: 'flex', minWidth: 0, ...(mobile ? { flexDirection: 'column', alignItems: 'flex-start' } : { alignItems: 'center', gap: 8 }) }}>
        {user && (
          <ProjectPicker id={project?.id} name={project?.name} beforeLeave={beforeLeave} style={{ maxWidth: mobile ? '100%' : 280, ...(mobile && title ? { fontSize: 12, padding: 0, minHeight: 24, justifyContent: 'flex-start', color: t.textSecondary } : {}) }} />
        )}
        {title && (
          <div style={{ display: 'flex', alignItems: 'center', gap: mobile ? 4 : 8, minWidth: 0, maxWidth: '100%' }}>
            {!mobile && <span aria-hidden="true" style={{ color: t.textDim }}>/</span>}
            <span title={title} style={{ color: t.text, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{title}</span>
            {titleExtra}
          </div>
        )}
      </div>
      <div style={{ flex: 1 }} />
      {status}
      {showSave && (
        <button
          onClick={onSave}
          disabled={saving}
          style={{
            background: saving ? t.btnDisabled : t.accent, color: '#fff', border: 'none', borderRadius: 4, flexShrink: 0,
            padding: mobile ? '10px 12px' : '6px 16px', cursor: saving ? 'not-allowed' : 'pointer', fontSize: 13,
          }}
        >
          {saving ? tr('common.saving') : tr('common.save')}
        </button>
      )}
      {user ? (
        <>
          <NotificationBell />
          <AccountMenu user={user} onSignOut={signOut} />
        </>
      ) : (
        <>
          <Link to={`/login?${next}`} style={entry(false)}>{tr('nav.sign_in')}</Link>
          <Link to={`/login?mode=register&${next}`} style={entry(true)}>{tr('nav.sign_up')}</Link>
          <LanguageSwitcher />
        </>
      )}
    </header>
  );
}
