import React from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../store/theme.js';

// Tanıtım sayfasındaki "doğum" anlatımı: bir ihtiyaç gereksinime, fonksiyonlara, yapıya
// dönüşür ve @PayandaItem ile kimliğini alıp Payanda'ya (hayat tüneline) geçer.
// Görsel yalnızca SVG; düğümler sırayla belirir, hareket prefers-reduced-motion altında durur.

const BRAND = '#A0522D';
const SERIF = 'Georgia, "Times New Roman", serif';
const MONO = '"JetBrains Mono", Menlo, Consolas, monospace';

const CY = 170;
const FN_Y = [95, 170, 245];
const PART_Y = [50, 110, 170, 230, 290];
// Her parça hangi fonksiyondan çıkıyor (yalnızca görsel bağ)
const PART_FROM = [0, 0, 1, 2, 2];
const MOMENTS = [1, 2, 3, 4] as const;

export default function BirthStory({ wrap, eyebrow, h2, lede }: {
  wrap: React.CSSProperties;
  eyebrow: React.CSSProperties;
  h2: React.CSSProperties;
  lede: React.CSSProperties;
}) {
  const { t: tr } = useTranslation();
  const t = useTheme();

  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const mx = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
  };
  const node = (x: number, y: number, w: number, label: string, delay: number, strong = false) => (
    <g className="dogum-adim" style={{ animationDelay: `${delay}s` }}>
      <rect x={x - w / 2} y={y - 16} width={w} height={32} rx={6}
        fill={strong ? BRAND : t.bg} stroke={BRAND} strokeWidth={strong ? 0 : 1.4} />
      <text x={x} y={y + 5} textAnchor="middle" fontSize={14} fontFamily={SERIF} fill={strong ? '#fff' : t.text}>{label}</text>
    </g>
  );
  const cols: [number, string][] = [
    [70, tr('landing.birth_col_seed')],
    [250, tr('landing.birth_col_req')],
    [450, tr('landing.birth_col_fn')],
    [660, tr('landing.birth_col_part')],
    [880, tr('landing.birth_col_id')],
  ];

  return (
    <section style={{ padding: '56px 0', borderTop: `1px solid ${t.borderLight}` }}>
      <style>{`
        .dogum-adim { opacity: 0; animation: dogum-belir 0.6s ease forwards; }
        .dogum-bag { stroke-dasharray: 400; stroke-dashoffset: 400; animation: dogum-ciz 0.9s ease forwards; }
        .dogum-tohum { transform-origin: 70px ${CY}px; animation: dogum-nabiz 2.4s ease-in-out infinite; }
        @keyframes dogum-belir { to { opacity: 1; } }
        @keyframes dogum-ciz { to { stroke-dashoffset: 0; } }
        @keyframes dogum-nabiz { 0%, 100% { transform: scale(1); opacity: 0.55; } 50% { transform: scale(1.35); opacity: 0.25; } }
        @media (prefers-reduced-motion: reduce) {
          .dogum-adim { animation: none; opacity: 1; }
          .dogum-bag { animation: none; stroke-dashoffset: 0; }
          .dogum-tohum { animation: none; }
        }
      `}</style>
      <div style={wrap}>
        <div style={eyebrow}>{tr('landing.birth_eyebrow')}</div>
        <h2 style={h2}>{tr('landing.birth_title')}</h2>
        <p style={lede}>{tr('landing.birth_lead')}</p>

        <div style={{ overflowX: 'auto' }}>
        <svg viewBox="0 0 1000 340" role="img" aria-label={tr('landing.birth_aria')}
          style={{ display: 'block', width: '100%', minWidth: 720, height: 'auto', margin: '8px 0 28px' }}>
          {cols.map(([x, label]) => (
            <text key={label} x={x} y={18} textAnchor="middle" fontSize={11} letterSpacing="0.12em"
              fill={t.textMuted} style={{ textTransform: 'uppercase' }}>{label}</text>
          ))}

          {/* Bağlar */}
          <path className="dogum-bag" style={{ animationDelay: '0.3s' }} d={curve(78, CY, 192, CY)} fill="none" stroke={BRAND} strokeWidth={1.4} />
          {FN_Y.map((y, i) => (
            <path key={`f${i}`} className="dogum-bag" style={{ animationDelay: '0.9s' }} d={curve(308, CY, 392, y)} fill="none" stroke={BRAND} strokeWidth={1.2} opacity={0.8} />
          ))}
          {PART_Y.map((y, i) => (
            <path key={`p${i}`} className="dogum-bag" style={{ animationDelay: '1.5s' }} d={curve(508, FN_Y[PART_FROM[i]], 612, y)} fill="none" stroke={BRAND} strokeWidth={1} opacity={0.6} />
          ))}
          <path className="dogum-bag" style={{ animationDelay: '2.1s' }} d={curve(708, PART_Y[0], 800, CY)} fill="none" stroke={BRAND} strokeWidth={1.4} strokeDasharray="4 4" />

          {/* Tohum: ihtiyaç */}
          <circle className="dogum-tohum" cx={70} cy={CY} r={22} fill={BRAND} />
          <circle cx={70} cy={CY} r={8} fill={BRAND} />
          <text x={70} y={CY + 44} textAnchor="middle" fontSize={13} fontStyle="italic" fontFamily={SERIF} fill={t.textSecondary}>
            {tr('landing.birth_seed')}
          </text>

          {node(250, CY, 116, tr('landing.birth_req'), 0.6)}
          {FN_Y.map((y, i) => <React.Fragment key={`fn${i}`}>{node(450, y, 116, tr(`landing.birth_fn${i + 1}`), 1.2)}</React.Fragment>)}
          {PART_Y.map((y, i) => <React.Fragment key={`pt${i}`}>{node(660, y, 96, tr(`landing.birth_part${i + 1}`), 1.8)}</React.Fragment>)}

          {/* Kimlik: @PayandaItem */}
          <g className="dogum-adim" style={{ animationDelay: '2.5s' }}>
            <rect x={800} y={CY - 46} width={160} height={92} rx={8} fill={BRAND} />
            <text x={880} y={CY - 20} textAnchor="middle" fontSize={13} fontFamily={MONO} fill="#fff">@PayandaItem</text>
            <text x={880} y={CY + 4} textAnchor="middle" fontSize={15} fontFamily={SERIF} fill="#fff">{tr('landing.birth_part1')}</text>
            <text x={880} y={CY + 26} textAnchor="middle" fontSize={12} fontFamily={MONO} fill="#fff" opacity={0.85}>CHZ-GVD-0001 · A</text>
            <text x={880} y={CY + 72} textAnchor="middle" fontSize={13} fontStyle="italic" fontFamily={SERIF} fill={BRAND}>
              {tr('landing.birth_to_payanda')} →
            </text>
          </g>
        </svg>
        </div>

        <ol style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          {MOMENTS.map((n) => (
            <li key={n} style={{ borderTop: `2px solid ${BRAND}`, paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
              <strong style={{ fontFamily: SERIF, fontWeight: 400, fontSize: 18 }}>{tr(`landing.birth_m${n}_title`)}</strong>
              <span style={{ color: t.textSecondary, fontSize: 13.5, lineHeight: 1.55 }}>{tr(`landing.birth_m${n}_text`)}</span>
              <pre style={{
                margin: 0, padding: '10px 12px', background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6,
                fontFamily: MONO, fontSize: 12, lineHeight: 1.5, color: t.text, overflowX: 'auto', whiteSpace: 'pre',
              }}>{tr(`landing.birth_m${n}_code`)}</pre>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
