import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { safeNextPath } from '../utils/safe-next.js';
import { api, ApiError } from '../services/api-client.js';
import { useAuthStore } from '../store/auth.js';
import { useTheme } from '../store/theme.js';

function describeError(err: unknown, fallbackKey: string, translate: (key: string, opts?: Record<string, unknown>) => string): string {
  if (err instanceof ApiError) {
    if (err.translated) return err.message;
    return translate(`errors.${err.code}`, { defaultValue: err.message });
  }
  if (err instanceof Error && err.message) return err.message;
  return translate(fallbackKey);
}

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'reset'>('login');
  const [form, setForm] = useState({ email: '', password: '', name: '' });
  const [resetForm, setResetForm] = useState({ newPassword: '', confirmPassword: '' });
  const [resetToken, setResetToken] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const googleBtnRef = useRef<HTMLDivElement>(null);
  const t = useTheme();
  const { t: tr } = useTranslation();

  // Handle URL params: ?verified=success/expired, ?reset=TOKEN
  useEffect(() => {
    const verified = searchParams.get('verified');
    const reset = searchParams.get('reset');
    // Tanıtım sayfasındaki "Ücretsiz hesap aç" düğmesi ?mode=register ile gelir
    if (searchParams.get('mode') === 'register' && !verified && !reset) {
      setMode('register');
    }
    if (verified === 'success') {
      setInfo(tr('auth.verify.success'));
      setMode('login');
    } else if (verified === 'expired') {
      setError(tr('auth.verify.expired'));
    }
    if (reset) {
      if (/^[a-f0-9]{64}$/.test(reset)) {
        setResetToken(reset);
        setMode('reset');
        setInfo('');
        setError('');
      } else {
        setError(tr('auth.reset.link_invalid'));
      }
    }
  }, [searchParams, tr]);

  // Google Sign-In callback
  const handleGoogleResponse = useCallback(async (response: { credential: string }) => {
    setError('');
    setLoading(true);
    try {
      const result = await api.auth.google(response.credential);
      setAuth(result.accessToken, result.user);
      navigate(safeNextPath(searchParams.get('next')));
    } catch (err) {
      setError(describeError(err, 'auth.google_failed', tr));
    } finally {
      setLoading(false);
    }
  }, [setAuth, navigate, tr, searchParams]);

  // Load Google Identity Services script
  const scriptRef = useRef<HTMLScriptElement | null>(null);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;

    const win = window as Window & { google?: { accounts?: { id?: { initialize: (opts: Record<string, unknown>) => void; renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void; cancel: () => void } } } };
    const initGoogle = () => {
      if (!win.google?.accounts?.id) return;
      win.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleResponse,
      });
      if (googleBtnRef.current) {
        win.google.accounts.id.renderButton(googleBtnRef.current, {
          theme: t.googleBtnTheme,
          size: 'large',
          width: 280,
          text: 'continue_with',
        });
      }
    };

    if (win.google?.accounts?.id) {
      initGoogle();
      return;
    }

    if (!scriptRef.current) {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = initGoogle;
      document.head.appendChild(script);
      scriptRef.current = script;
    }

    return () => {
      if (scriptRef.current) {
        scriptRef.current.remove();
        scriptRef.current = null;
      }
      if (win.google?.accounts?.id?.cancel) {
        win.google.accounts.id.cancel();
      }
    };
  }, [handleGoogleResponse]);

  const [showResend, setShowResend] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setShowResend(false);
    setLoading(true);
    try {
      if (mode === 'register') {
        await api.auth.register(form.email, form.password, form.name);
        setInfo(tr('auth.register.success'));
        setMode('login');
      } else {
        const result = await api.auth.login(form.email, form.password);
        setAuth(result.accessToken, result.user);
        navigate(safeNextPath(searchParams.get('next')));
      }
    } catch (err) {
      setError(describeError(err, 'auth.failed', tr));
      // Backend signals unverified email via 403 Forbidden on the login route;
      // surface the resend button so the user can self-recover.
      if (err instanceof ApiError && err.status === 403 && mode === 'login') {
        setShowResend(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setInfo('');
    try {
      await api.auth.resendVerify(form.email);
      setInfo(tr('auth.verify.resent'));
      setShowResend(false);
    } catch {
      setError(tr('auth.verify.resend_failed'));
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if (!form.email.trim()) { setError(tr('auth.forgot.email_required')); return; }
    setLoading(true);
    try {
      await api.auth.forgotPassword(form.email);
      setInfo(tr('auth.forgot.sent'));
    } catch (err) {
      setError(describeError(err, 'auth.forgot.failed', tr));
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if (resetForm.newPassword !== resetForm.confirmPassword) {
      setError(tr('auth.reset.passwords_mismatch'));
      return;
    }
    if (resetForm.newPassword.length < 8) {
      setError(tr('auth.reset.password_too_short'));
      return;
    }
    setLoading(true);
    try {
      await api.auth.resetPassword(resetToken, resetForm.newPassword);
      setInfo(tr('auth.reset.success'));
      setResetForm({ newPassword: '', confirmPassword: '' });
      // Clear the reset token from URL and switch to login
      setSearchParams({});
      setMode('login');
    } catch (err) {
      setError(describeError(err, 'auth.reset.failed', tr));
    } finally {
      setLoading(false);
    }
  };

  const switchMode = (m: 'login' | 'register' | 'forgot') => {
    setMode(m);
    setError('');
    setInfo('');
    setShowResend(false);
  };

  const inputStyle: React.CSSProperties = {
    background: t.bgInput, border: `1px solid ${t.border}`, borderRadius: 4,
    padding: '9px 12px', color: t.text, fontSize: 13, outline: 'none', width: '100%',
    boxSizing: 'border-box',
  };

  return (
    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: t.bg }}>
      <div style={{ background: t.bgSecondary, padding: '40px 24px', borderRadius: 8, width: '100%', maxWidth: 360, margin: '0 16px', border: `1px solid ${t.border}` }}>
        <div style={{ marginBottom: 8 }}>
          <h1 style={{ color: '#A0522D', fontSize: 28, fontFamily: 'Georgia, "Times New Roman", serif', fontStyle: 'italic', margin: 0 }}>SysteModel</h1>
        </div>
        <p style={{ color: t.textSecondary, marginBottom: 32, fontSize: 13 }}>{tr('auth.brand_tagline')}</p>

        {/* ── Reset Password Form (from email link) ──────────────────── */}
        {mode === 'reset' && (
          <>
            <h2 style={{ color: t.text, fontSize: 16, marginBottom: 16 }}>{tr('auth.reset.title')}</h2>
            <form onSubmit={handleResetPassword} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input
                type="password" placeholder={tr('auth.reset.new_password_placeholder')}
                value={resetForm.newPassword}
                onChange={(e) => setResetForm(f => ({ ...f, newPassword: e.target.value }))}
                required minLength={8}
                style={inputStyle}
              />
              <input
                type="password" placeholder={tr('auth.reset.confirm_placeholder')}
                value={resetForm.confirmPassword}
                onChange={(e) => setResetForm(f => ({ ...f, confirmPassword: e.target.value }))}
                required minLength={8}
                style={inputStyle}
              />
              {error && <div style={{ color: t.error, fontSize: 13 }}>{error}</div>}
              {info && <div style={{ color: t.success, fontSize: 13 }}>{info}</div>}
              <button type="submit" disabled={loading} style={{
                background: loading ? t.btnDisabled : t.accent, color: '#fff',
                border: 'none', borderRadius: 4, padding: '10px 0',
                cursor: loading ? 'not-allowed' : 'pointer', fontSize: 14, marginTop: 4,
              }}>
                {loading ? tr('common.please_wait') : tr('auth.reset.submit')}
              </button>
            </form>
            <button
              onClick={() => { switchMode('login'); setSearchParams({}); }}
              style={{ background: 'none', border: 'none', color: t.info, cursor: 'pointer', fontSize: 12, marginTop: 16, padding: 0 }}
            >
              {tr('common.back_to_signin')}
            </button>
          </>
        )}

        {/* ── Forgot Password Form ───────────────────────────────────── */}
        {mode === 'forgot' && (
          <>
            <h2 style={{ color: t.text, fontSize: 16, marginBottom: 8 }}>{tr('auth.forgot.title')}</h2>
            <p style={{ color: t.textSecondary, fontSize: 12, marginBottom: 16, lineHeight: 1.5 }}>
              {tr('auth.forgot.description')}
            </p>
            <form onSubmit={handleForgotPassword} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <input
                type="email" placeholder={tr('auth.login.email_placeholder')}
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                required
                style={inputStyle}
              />
              {error && <div style={{ color: t.error, fontSize: 13 }}>{error}</div>}
              {info && <div style={{ color: t.success, fontSize: 13 }}>{info}</div>}
              <button type="submit" disabled={loading} style={{
                background: loading ? t.btnDisabled : t.accent, color: '#fff',
                border: 'none', borderRadius: 4, padding: '10px 0',
                cursor: loading ? 'not-allowed' : 'pointer', fontSize: 14, marginTop: 4,
              }}>
                {loading ? tr('auth.forgot.sending') : tr('auth.forgot.submit')}
              </button>
            </form>
            <button
              onClick={() => switchMode('login')}
              style={{ background: 'none', border: 'none', color: t.info, cursor: 'pointer', fontSize: 12, marginTop: 16, padding: 0 }}
            >
              {tr('common.back_to_signin')}
            </button>
          </>
        )}

        {/* ── Login / Register Form ──────────────────────────────────── */}
        {(mode === 'login' || mode === 'register') && (
          <>
            <div style={{ display: 'flex', marginBottom: 24, gap: 8 }}>
              {(['login', 'register'] as const).map((m) => (
                <button key={m} onClick={() => switchMode(m)} style={{
                  flex: 1, padding: '8px 0', border: 'none', borderRadius: 4, cursor: 'pointer', fontSize: 13,
                  background: mode === m ? t.accent : t.btnBg, color: mode === m ? '#fff' : t.textSecondary,
                }}>
                  {m === 'login' ? tr('auth.tabs.login') : tr('auth.tabs.register')}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {mode === 'register' && (
                <input
                  placeholder={tr('auth.register.name_placeholder')}
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  required
                  style={inputStyle}
                />
              )}
              <input
                type="email" placeholder={tr('auth.login.email_placeholder')}
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                required
                style={inputStyle}
              />
              <input
                type="password" placeholder={tr('auth.login.password_placeholder')}
                value={form.password}
                onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                required
                minLength={mode === 'register' ? 8 : undefined}
                style={inputStyle}
              />
              {mode === 'login' && (
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  style={{
                    background: 'none', border: 'none', color: t.info, cursor: 'pointer',
                    fontSize: 12, padding: 0, textAlign: 'right', marginTop: -4,
                  }}
                >
                  {tr('auth.login.forgot_link')}
                </button>
              )}
              {error && <div style={{ color: t.error, fontSize: 13 }}>{error}</div>}
              {showResend && form.email && (
                <button type="button" onClick={handleResend} style={{
                  background: 'none', border: `1px solid ${t.border}`, borderRadius: 4,
                  color: t.info, fontSize: 12, padding: '6px 0', cursor: 'pointer',
                }}>
                  {tr('auth.verify.resend_button')}
                </button>
              )}
              {info && <div style={{ color: t.success, fontSize: 13 }}>{info}</div>}
              <button type="submit" disabled={loading} style={{
                background: loading ? t.btnDisabled : t.accent, color: '#fff',
                border: 'none', borderRadius: 4, padding: '10px 0',
                cursor: loading ? 'not-allowed' : 'pointer', fontSize: 14, marginTop: 8,
              }}>
                {loading ? tr('common.please_wait') : mode === 'login' ? tr('auth.login.submit') : tr('auth.register.submit')}
              </button>
            </form>

            {/* Google Sign-In */}
            {GOOGLE_CLIENT_ID && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '20px 0' }}>
                  <div style={{ flex: 1, height: 1, background: t.border }} />
                  <span style={{ color: t.textMuted, fontSize: 12 }}>{tr('common.or')}</span>
                  <div style={{ flex: 1, height: 1, background: t.border }} />
                </div>
                <div ref={googleBtnRef} style={{ display: 'flex', justifyContent: 'center' }} />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
