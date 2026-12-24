import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../store/auth.js';
import { useTheme } from '../store/theme.js';
import LanguageSwitcher from '../components/LanguageSwitcher.js';
import BirthStory from '../components/landing/BirthStory.js';
import { useIsMobile } from '../hooks/useIsMobile.js';

// Tanıtım sayfası (systemodel.com/). Dijital mühendislik altyapısını (Systemodel, Payanda,
// System2Product) ve kayıttan başlayan adımları anlatır. Aynı içerik payandalab.com ve
// system2product.com ana sayfalarında da var; bilgi değişirse üçü birlikte güncellenir.

const BRAND = '#A0522D';
const SERIF = 'Georgia, "Times New Roman", serif';

const SITES = [
  { key: 'systemodel', name: 'Systemodel', url: 'https://systemodel.com', live: true },
  { key: 'payanda', name: 'Payanda', url: 'https://payandalab.com', live: true },
  { key: 's2p', name: 'System2Product', url: 'https://system2product.com', live: false },
] as const;

const STEPS = [1, 2, 3, 4, 5] as const;
const SOON_STEPS = new Set<number>([5]);

const TOOLS = ['editor', 'ai', 'mcp', 'pilot', 'api', 'team', 'training'] as const;

export default function LandingPage() {
  const { t: tr } = useTranslation();
  const t = useTheme();
  const token = useAuthStore((s) => s.token);
  const mobile = useIsMobile();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    document.title = tr('landing.meta_title');
  }, [tr]);

  const wrap: React.CSSProperties = { maxWidth: 1040, margin: '0 auto', padding: '0 24px' };
  const eyebrow: React.CSSProperties = {
    color: BRAND, fontSize: 12, letterSpacing: '0.12em', textTransform: 'uppercase', fontWeight: 600, marginBottom: 12,
  };
  const h2: React.CSSProperties = { fontFamily: SERIF, fontSize: 30, fontWeight: 400, color: t.text, margin: '0 0 12px' };
  const lede: React.CSSProperties = { color: t.textSecondary, fontSize: 15, lineHeight: 1.6, maxWidth: 680, margin: '0 0 28px' };
  const card: React.CSSProperties = {
    background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 8, padding: 20,
    display: 'flex', flexDirection: 'column', gap: 8, color: t.text, textDecoration: 'none',
  };
  const grid = (min: number): React.CSSProperties => ({
    display: 'grid', gap: 14, gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`,
  });
  const primaryBtn: React.CSSProperties = {
    background: BRAND, color: '#fff', padding: '11px 20px', borderRadius: 4, fontSize: 14, fontWeight: 600, textDecoration: 'none',
  };
  const ghostBtn: React.CSSProperties = {
    border: `1px solid ${t.btnBorder}`, color: t.text, padding: '10px 20px', borderRadius: 4, fontSize: 14, textDecoration: 'none',
  };
  const badge = (live: boolean): React.CSSProperties => ({
    fontSize: 11, padding: '2px 8px', borderRadius: 10, whiteSpace: 'nowrap',
    background: live ? t.successBg : '#fff3e0', color: live ? t.success : t.warning,
  });
  const section: React.CSSProperties = { padding: '56px 0', borderTop: `1px solid ${t.borderLight}` };

  const navLinks = (
    <>
      <Link to="/training" style={{ color: t.textSecondary, fontSize: 14, textDecoration: 'none' }}>{tr('landing.nav_training')}</Link>
      <a href="https://payandalab.com/araclar" style={{ color: t.textSecondary, fontSize: 14, textDecoration: 'none' }}>{tr('landing.nav_tools')}</a>
      {token ? (
        <Link to="/projects" style={primaryBtn}>{tr('landing.nav_projects')}</Link>
      ) : (
        <>
          <Link to="/login" style={{ color: t.textSecondary, fontSize: 14, textDecoration: 'none' }}>{tr('landing.nav_login')}</Link>
          <Link to="/login?mode=register" style={primaryBtn}>{tr('landing.nav_register')}</Link>
        </>
      )}
    </>
  );

  return (
    <div style={{ height: '100%', overflowY: 'auto', background: t.bg, color: t.text }}>
      <header style={{ borderBottom: `1px solid ${t.border}`, position: 'sticky', top: 0, background: t.bg, zIndex: 10 }}>
        <div style={{ ...wrap, display: 'flex', alignItems: 'center', gap: 18, height: 60 }}>
          <span style={{ color: BRAND, fontSize: 22, fontFamily: SERIF, fontStyle: 'italic', marginRight: 'auto' }}>SysteModel</span>
          {mobile ? (
            <button type="button" aria-label={tr('landing.menu')} aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}
              style={{ background: 'none', border: `1px solid ${t.btnBorder}`, borderRadius: 4, color: t.text, fontSize: 20, width: 44, height: 44 }}>
              &#9776;
            </button>
          ) : navLinks}
          <LanguageSwitcher />
        </div>
        {mobile && menuOpen && (
          <nav style={{ ...wrap, display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 12, alignItems: 'stretch', textAlign: 'center' }}>
            {navLinks}
          </nav>
        )}
      </header>

      <main>
        <section style={{ ...wrap, padding: '72px 24px 64px' }}>
          <div style={eyebrow}>{tr('landing.eyebrow')}</div>
          <h1 style={{ fontFamily: SERIF, fontSize: 48, fontWeight: 400, lineHeight: 1.1, margin: '0 0 20px', color: t.text }}>
            {tr('landing.title')}
          </h1>
          <p style={{ fontFamily: SERIF, fontStyle: 'italic', fontSize: 20, lineHeight: 1.45, color: BRAND, maxWidth: 720, margin: '0 0 16px' }}>
            {tr('landing.motto')}
          </p>
          <p style={{ ...lede, fontSize: 17, maxWidth: 720 }}>{tr('landing.lead')}</p>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {token ? (
              <Link to="/projects" style={primaryBtn}>{tr('landing.cta_projects')}</Link>
            ) : (
              <Link to="/login?mode=register" style={primaryBtn}>{tr('landing.cta_register')}</Link>
            )}
            <a href="#baslangic" style={ghostBtn}>{tr('landing.cta_steps')}</a>
          </div>
        </section>

        <BirthStory wrap={wrap} eyebrow={eyebrow} h2={h2} lede={lede} />

        <section style={section}>
          <div style={wrap}>
            <div style={eyebrow}>{tr('landing.sites_eyebrow')}</div>
            <h2 style={h2}>{tr('landing.sites_title')}</h2>
            <p style={{ ...lede, fontFamily: SERIF, fontStyle: 'italic', color: t.text }}>{tr('landing.motto')}</p>
            <p style={lede}>{tr('landing.sites_lead')}</p>
            <div style={grid(260)}>
              {SITES.map((s) => (
                <a key={s.key} href={s.url} style={card}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: BRAND, fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                      {tr(`landing.site_${s.key}_role`)}
                    </span>
                    <span style={badge(s.live)}>{s.live ? tr('landing.status_live') : tr('landing.status_soon')}</span>
                  </div>
                  <strong style={{ fontFamily: SERIF, fontSize: 20, fontWeight: 400 }}>{s.name}</strong>
                  <span style={{ fontFamily: SERIF, fontStyle: 'italic', color: BRAND, fontSize: 15 }}>{tr(`landing.site_${s.key}_motto`)}</span>
                  <span style={{ color: t.textSecondary, fontSize: 14, lineHeight: 1.55 }}>{tr(`landing.site_${s.key}_text`)}</span>
                  <span style={{ color: t.textMuted, fontSize: 12 }}>{s.url.replace('https://', '')} →</span>
                </a>
              ))}
            </div>
          </div>
        </section>

        <section id="baslangic" style={section}>
          <div style={wrap}>
            <div style={eyebrow}>{tr('landing.steps_eyebrow')}</div>
            <h2 style={h2}>{tr('landing.steps_title')}</h2>
            <p style={lede}>{tr('landing.steps_lead')}</p>
            <ol style={{ listStyle: 'none', padding: 0, margin: '0 0 28px' }}>
              {STEPS.map((n) => (
                <li key={n} style={{ display: 'flex', gap: 18, padding: '18px 0', borderBottom: `1px dashed ${t.border}` }}>
                  <span style={{ color: BRAND, fontWeight: 600, minWidth: 28, fontSize: 15 }}>{`0${n}`}</span>
                  <div>
                    <div style={{ fontFamily: SERIF, fontSize: 19, marginBottom: 6, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      {tr(`landing.step${n}_title`)}
                      {SOON_STEPS.has(n) && <span style={badge(false)}>{tr('landing.status_soon')}</span>}
                    </div>
                    <div style={{ color: t.textSecondary, fontSize: 14, lineHeight: 1.6, maxWidth: 720 }}>{tr(`landing.step${n}_text`)}</div>
                  </div>
                </li>
              ))}
            </ol>
            {!token && <Link to="/login?mode=register" style={primaryBtn}>{tr('landing.cta_register')}</Link>}
          </div>
        </section>

        <section style={section}>
          <div style={wrap}>
            <div style={eyebrow}>{tr('landing.tools_eyebrow')}</div>
            <h2 style={h2}>{tr('landing.tools_title')}</h2>
            <div style={{ ...grid(220), marginTop: 20 }}>
              {TOOLS.map((k) => (
                <div key={k} style={card}>
                  <strong style={{ fontSize: 15 }}>{tr(`landing.tool_${k}_title`)}</strong>
                  <span style={{ color: t.textSecondary, fontSize: 13, lineHeight: 1.55 }}>{tr(`landing.tool_${k}_text`)}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section style={section}>
          <div style={wrap}>
            <div style={eyebrow}>{tr('landing.ai_eyebrow')}</div>
            <h2 style={h2}>{tr('landing.ai_title')}</h2>
            <p style={lede}>{tr('landing.ai_text')}</p>
          </div>
        </section>
      </main>

      <footer style={{ borderTop: `1px solid ${t.border}`, padding: '24px 0', color: t.textMuted, fontSize: 13 }}>
        <div style={{ ...wrap, display: 'flex', gap: 18, flexWrap: 'wrap' }}>
          <span>Systemodel</span>
          <a href="https://payandalab.com/araclar" style={{ color: t.textMuted }}>{tr('landing.footer_payanda')}</a>
          <a href="https://system2product.com" style={{ color: t.textMuted }}>{tr('landing.footer_s2p')}</a>
        </div>
      </footer>
    </div>
  );
}
