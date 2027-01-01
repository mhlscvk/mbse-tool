/**
 * Permanent address of a project for other tools: /projects/by-api-id/<SysML v2 API project id>
 * (docs/sysml-v2-api.md, "Address of a project"). Opens the project's main file, or the projects page with the
 * project selected. Signed out → /login?next=… and back here.
 */
import React, { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../services/api-client.js';
import { useAuthStore } from '../store/auth.js';
import { useTheme } from '../store/theme.js';
import type { OpenedProject } from './NewPlanProjectPage.js';

export default function OpenByApiIdPage() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { apiId = '' } = useParams();
  const token = useAuthStore((s) => s.token);
  const [failed, setFailed] = useState<{ text?: string } | null>(null); // no text: not found
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!token) return;
    let left = false;
    setFailed(null);
    api.projects.byApiId(apiId).then(({ projectId, fileId }) => {
      if (left) return;
      const state: OpenedProject = { openProject: projectId };
      if (fileId) navigate(`/projects/${projectId}/files/${fileId}`, { replace: true });
      else navigate('/projects', { replace: true, state });
    }, (err: unknown) => {
      if (left) return;
      setFailed(err instanceof ApiError && err.status === 404 ? {} : { text: err instanceof Error ? err.message : String(err) });
    });
    return () => { left = true; };
  }, [token, apiId, attempt, navigate]);

  if (!token) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;

  const button: React.CSSProperties = {
    padding: '10px 16px', minHeight: 40, fontSize: 14, borderRadius: 6, cursor: 'pointer',
    border: `1px solid ${t.btnBorder}`, background: t.btnBg, color: t.text,
  };
  return (
    <main style={{ minHeight: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 16, boxSizing: 'border-box', background: t.bg, color: t.text, fontSize: 14, textAlign: 'center' }}>
      {failed ? (
        <>
          <p role="alert" style={{ margin: 0, maxWidth: 480, lineHeight: 1.5 }}>{failed.text ?? tr('project_address.not_found')}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
            {failed.text !== undefined && <button type="button" onClick={() => setAttempt((n) => n + 1)} style={button}>{tr('project_address.retry')}</button>}
            <button type="button" onClick={() => navigate('/projects')} style={button}>{tr('project_address.to_projects')}</button>
          </div>
        </>
      ) : <div role="status">{tr('project_address.opening')}</div>}
    </main>
  );
}
