import { describe, it, expect } from 'vitest';
import { commonFields, refusal, refusalText } from './common-errors.js';

const KOD = /^[a-z][a-z0-9-]*$/;

describe('common error shape', () => {
  it('adds the shared fields next to the diagnostic\'s own', () => {
    const d = commonFields({ severity: 'error' as const, message: "Couldn't resolve reference to Type 'Motr'.", source: 'SysML Pilot', line: 3 });
    expect(d).toMatchObject({ line: 3, kaynak: 'SysML Pilot', onem: 'hata', kod: 'ad-bulunamadi', ileti: d.message });
    expect(d.ipucu).toBeTruthy();
  });

  it('prefers the diagnostic\'s hint and rule, and always has a valid code and hint', () => {
    expect(commonFields({ severity: 'warning' as const, message: 'x', source: 'Payanda', rule: 'untypedUsage', hint: 'h' }))
      .toMatchObject({ kod: 'untypedusage', onem: 'uyari', ipucu: 'h' });
    for (const source of ['SysML Pilot', 'Payanda', 'Görünüm']) {
      const d = commonFields({ severity: 'error' as const, message: 'something new', source });
      expect(d.kod).toMatch(KOD);
      expect(d.ipucu).toBeTruthy();
    }
  });

  it('describes a refusal that is not a diagnostic', () => {
    expect(refusal('Project not found or access denied')).toMatchObject({ kod: 'bulunamadi', arac: 'list_files' });
    expect(refusalText('boom').startsWith('Error: boom\n\n{')).toBe(true);
    expect(refusal('boom').ipucu).toBeTruthy();
  });
});
