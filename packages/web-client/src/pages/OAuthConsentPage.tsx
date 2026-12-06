/**
 * OAuth consent page for remote MCP clients (claude.ai custom connector).
 * The API's /api/oauth/authorize sends the browser here with ?req=<id>.
 * Signed out → /login?next=… and back. Shows who asks, where the browser
 * returns to and what is granted; Connect / Cancel sends the browser to the
 * client's redirect URI (returned by the API).
 */
import React, { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, type OAuthConsentInfo } from '../services/api-client.js';
import { useAuthStore } from '../store/auth.js';
import { useTheme } from '../store/theme.js';

export default function OAuthConsentPage() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [params] = useSearchParams();
  const token = useAuthStore(s => s.token);
  const email = useAuthStore(s => s.user?.email);
  const requestId = params.get('req') ?? '';
  const [info, setInfo] = useState<OAuthConsentInfo | null>(null);
  const signin = info?.kind === 'signin';
  const [state, setState] = useState<'loading' | 'ready' | 'working' | 'expired' | 'error'>('loading');

  useEffect(() => {
    if (!token || !requestId) return;
    let cancelled = false;
    api.oauth.request(requestId)
      .then(data => { if (!cancelled) { setInfo(data); setState('ready'); } })
      .catch(() => { if (!cancelled) setState('expired'); });
    return () => { cancelled = true; };
  }, [token, requestId]);

  if (!token) {
    return <Navigate to={`/login?next=${encodeURIComponent(`/oauth/consent?req=${requestId}`)}`} replace />;
  }

  const decide = async (approve: boolean) => {
    setState('working');
    try {
      const { redirectUrl } = await api.oauth.decide(requestId, approve);
      window.location.assign(redirectUrl);
    } catch {
      setState('error');
    }
  };

  const card: React.CSSProperties = {
    maxWidth: 440, width: '100%', background: t.bgSecondary, border: `1px solid ${t.border}`,
    borderRadius: 8, padding: 24, boxSizing: 'border-box',
  };
  const btn = (primary: boolean): React.CSSProperties => ({
    flex: 1, padding: '12px 16px', fontSize: 15, borderRadius: 6, cursor: state === 'working' ? 'wait' : 'pointer',
    border: primary ? 'none' : `1px solid ${t.border}`,
    background: primary ? t.accent : 'transparent', color: primary ? '#fff' : t.text,
    opacity: state === 'working' ? 0.6 : 1,
  });

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, background: t.bg }}>
      <div style={card}>
        <h1 style={{ color: t.text, fontSize: 20, margin: '0 0 16px' }}>{tr(signin ? 'oauth.signin_title' : 'oauth.title')}</h1>

        {state === 'loading' && <p style={{ color: t.textSecondary }}>…</p>}

        {(state === 'expired' || !requestId) && (
          <p style={{ color: t.error, fontSize: 14, lineHeight: 1.5 }}>{tr('oauth.expired')}</p>
        )}

        {state === 'error' && <p style={{ color: t.error, fontSize: 14 }}>{tr('oauth.error')}</p>}

        {info && (state === 'ready' || state === 'working') && (
          <>
            <p style={{ color: t.text, fontSize: 15, lineHeight: 1.5, margin: '0 0 8px' }}>
              {tr('oauth.asks', { client: info.clientName })}
            </p>
            <p style={{ color: t.textSecondary, fontSize: 13, margin: '0 0 4px' }}>
              {tr('oauth.signed_in_as', { email: email ?? '' })}
            </p>
            <p style={{ color: t.textSecondary, fontSize: 13, margin: '0 0 16px' }}>
              {tr('oauth.redirect_to')}{' '}<strong style={{ color: t.text }}>{info.redirectHost}</strong>
            </p>

            <div style={{ color: t.text, fontSize: 14, marginBottom: 8 }}>{tr('oauth.grants_title')}</div>
            {signin ? (
              <>
                <ul style={{ color: t.textSecondary, fontSize: 14, lineHeight: 1.6, margin: '0 0 8px', paddingLeft: 20 }}>
                  <li>{tr('oauth.grant_profile')}</li>
                </ul>
                <p style={{ color: t.textSecondary, fontSize: 13, margin: '0 0 20px' }}>{tr('oauth.grant_no_projects')}</p>
              </>
            ) : (
              <>
                <ul style={{ color: t.textSecondary, fontSize: 14, lineHeight: 1.6, margin: '0 0 8px', paddingLeft: 20 }}>
                  <li>{tr('oauth.grant_read')}</li>
                  <li>{tr('oauth.grant_write')}</li>
                </ul>
                <p style={{ color: t.textSecondary, fontSize: 13, margin: '0 0 4px' }}>{tr('oauth.grant_no_delete')}</p>
                <p style={{ color: t.textSecondary, fontSize: 12, margin: '0 0 20px' }}>{tr('oauth.revoke_hint')}</p>
              </>
            )}

            <div style={{ display: 'flex', gap: 12 }}>
              <button type="button" disabled={state === 'working'} onClick={() => decide(false)} style={btn(false)}>
                {tr('oauth.btn_cancel')}
              </button>
              <button type="button" disabled={state === 'working'} onClick={() => decide(true)} style={btn(true)}>
                {state === 'working' ? tr('oauth.working') : tr(signin ? 'oauth.btn_signin' : 'oauth.btn_connect')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
