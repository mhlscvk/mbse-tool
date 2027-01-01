import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ViewType } from '@systemodel/shared-types';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { useTheme } from '../../store/theme.js';
import SearchList from '../SearchList.js';

/** The standard views of SysML v2 with their short names. */
export const VIEWS: readonly (readonly [ViewType, string])[] = [
  ['general', 'GV'], ['interconnection', 'IV'], ['action-flow', 'AFV'], ['state-transition', 'STV'],
  ['sequence', 'SEQ'], ['grid', 'GRD'], ['browser', 'BRW'], ['geometry', 'GEO'],
];

/** "View: <name>": opens the list of views, each with a sentence; also found by its short name. */
export default function ViewPicker({ value, onChange }: { value: ViewType; onChange: (view: ViewType) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const mobile = useIsMobile();
  const key = (view: ViewType) => `editor.view_${view.replace('-', '_')}`;
  return (
    <SearchList
      label={tr('editor.view')} showLabel={!mobile} value={value}
      options={VIEWS.map(([id, short]) => ({ id, short, name: tr(key(id)), detail: tr(`${key(id)}_detail`) }))}
      onChoose={(id) => { if (id !== value) onChange(id as ViewType); }}
      buttonStyle={{ background: t.btnBg, border: `1px solid ${t.btnBorder}`, borderRadius: 3, color: t.text, fontSize: 12, fontWeight: 600, padding: mobile ? '8px 10px' : '3px 8px' }}
    >{tr(key(value))}</SearchList>
  );
}
