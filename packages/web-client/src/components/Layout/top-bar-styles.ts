import type { CSSProperties } from 'react';
import type { useTheme } from '../../store/theme.js';

type Theme = ReturnType<typeof useTheme>;

/** A round or square button of the top bar; large enough for a finger on phones. */
export const iconButton = (t: Theme, mobile: boolean, open: boolean): CSSProperties => ({
  position: 'relative', width: mobile ? 40 : 32, height: mobile ? 40 : 32, padding: 0, flexShrink: 0,
  display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', borderRadius: 4,
  background: open ? t.accent : 'transparent', color: open ? '#fff' : t.textSecondary, border: `1px solid ${open ? t.accent : t.border}`,
});

/** What such a button opens: under it, on phones across the screen. */
export const panelPlace = (t: Theme, mobile: boolean): CSSProperties => ({
  ...(mobile ? { position: 'fixed', top: 52, left: 8, right: 8 } : { position: 'absolute', top: 38, right: 0 }),
  zIndex: 9999, maxHeight: 'calc(100vh - 64px)', overflowY: 'auto', padding: '4px 0',
  background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6, boxShadow: t.shadow,
});
