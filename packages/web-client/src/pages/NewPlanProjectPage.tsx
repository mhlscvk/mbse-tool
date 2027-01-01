/**
 * New project from a plan draft: /projects/new?name=…&plan_draft=… (docs/sysml-v2-api.md, "Projects opened from a
 * plan draft"). Opening the link creates nothing; only the button does. The same draft again opens the project it
 * already made. Signed out → /login?next=… and back to the same form.
 */
import React, { useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../services/api-client.js';
import { useAuthStore } from '../store/auth.js';
import { useTheme } from '../store/theme.js';
import { PROJECT_NAME_MAX, readPlanLink } from '../utils/plan-link.js';

/** Handed to the projects page, which selects the project; from a plan it also says which of the two happened. */
export interface OpenedProject { openProject: string; created?: boolean }

export default function NewPlanProjectPage() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const token = useAuthStore((s) => s.token);
  const email = useAuthStore((s) => s.user?.email);
  const link = readPlanLink(params);
  const [name, setName] = useState(link.name);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const sent = useRef(false); // a second click comes before the button is drawn disabled

  if (!token) {
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!link.planDraft || !name.trim() || sent.current) return;
    sent.current = true;
    setWorking(true);
    setError('');
    try {
      const project = await api.projects.createFromPlan(name.trim(), link.planDraft);
      const state: OpenedProject = { openProject: project.id, created: project.created };
      navigate('/projects', { replace: true, state });
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('projects.err_create_project'));
      sent.current = false;
      setWorking(false);
    }
  };

  const button = (primary: boolean, disabled = false): React.CSSProperties => ({
    padding: '10px 16px', minHeight: 40, fontSize: 14, borderRadius: 6, cursor: disabled ? 'default' : 'pointer',
    border: `1px solid ${primary ? 'transparent' : t.btnBorder}`,
    background: disabled ? t.btnDisabled : primary ? t.accent : t.btnBg, color: disabled ? t.textMuted : primary ? '#fff' : t.text,
  });
  const note: React.CSSProperties = { color: t.textSecondary, fontSize: 13, lineHeight: 1.5, margin: '0 0 12px', overflowWrap: 'anywhere' };
  const blocked = working || !name.trim();

  return (
    <div style={{ height: '100%', overflowY: 'auto', background: t.bg }}>
      <main style={{ minHeight: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, boxSizing: 'border-box' }}>
        <div style={{ maxWidth: 480, width: '100%', background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 8, padding: 24, boxSizing: 'border-box' }}>
          <h1 style={{ color: t.text, fontSize: 20, margin: '0 0 12px' }}>{tr('plan_project.title')}</h1>
          {!link.planDraft ? (
            <>
              <p role="alert" style={{ ...note, color: t.error }}>{tr('plan_project.bad_link')}</p>
              <button type="button" onClick={() => navigate('/projects')} style={button(true)}>{tr('plan_project.to_projects')}</button>
            </>
          ) : (
            <form onSubmit={create}>
              <p style={note}>{tr('plan_project.explain')}</p>
              <label htmlFor="plan-project-name" style={{ display: 'block', color: t.text, fontSize: 13, marginBottom: 4 }}>{tr('plan_project.name')}</label>
              <input
                id="plan-project-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={PROJECT_NAME_MAX}
                disabled={working}
                autoFocus
                autoComplete="off"
                style={{ width: '100%', boxSizing: 'border-box', marginBottom: 12, background: t.bgInput, border: `1px solid ${t.border}`, borderRadius: 4, padding: '8px 10px', color: t.text, fontSize: 14 }}
              />
              <p style={note}>{tr('plan_project.draft')} <code style={{ color: t.text }}>{link.planDraft}</code><br />{tr('plan_project.draft_note')}</p>
              <p style={note}>{tr('oauth.signed_in_as', { email: email ?? '' })}</p>
              {error && <p role="alert" style={{ ...note, color: t.error }}>{error}</p>}
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={() => navigate('/projects')} disabled={working} style={button(false)}>{tr('common.cancel')}</button>
                <button type="submit" disabled={blocked} style={button(true, blocked)}>
                  {working ? tr('plan_project.working') : tr('plan_project.create')}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
