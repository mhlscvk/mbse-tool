import { useTranslation } from 'react-i18next';
import type { PartNumberIssue, PartNumberReport } from '@systemodel/shared-types';
import { useTheme } from '../../store/theme.js';

interface Props {
  report: PartNumberReport | null;
  onSelect: (issue: PartNumberIssue) => void;
}

/** Strip above the editor: part numbers to fix, or that they could not be checked. The file is saved either way. */
export default function PartNumberNotice({ report, onSelect }: Props) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  if (!report?.applies || (!report.unchecked && report.issues.length === 0)) return null;
  return (
    <div role="status" style={{
      flexShrink: 0, maxHeight: 96, overflow: 'auto', padding: '5px 12px', fontSize: 12, color: t.text,
      background: '#fff8e1', borderBottom: `1px solid ${t.warning}`,
    }}>
      {report.issues.map((i) => (
        <div key={`${i.partNumber}:${i.line}:${i.column}`} style={{ cursor: 'pointer', padding: '1px 0' }} onClick={() => onSelect(i)}>
          <span style={{ color: t.warning }}>{'\u26A0'}</span>{' '}
          {tr(`editor.part_number_${i.status}`, { number: i.partNumber })}{' '}
          <span style={{ color: t.textMuted }}>{tr('editor.problems_line_col', { line: i.line, col: i.column })}</span>
        </div>
      ))}
      {report.unchecked && (
        <div style={{ padding: '1px 0' }}>
          <span style={{ color: t.warning }}>{'\u26A0'}</span> {tr(`editor.part_number_unchecked_${report.unchecked}`)}
        </div>
      )}
    </div>
  );
}
