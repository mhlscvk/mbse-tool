import { describe, it, expect } from 'vitest';
import { safeNextPath } from './safe-next.js';

describe('safeNextPath', () => {
  it('keeps paths on this site', () => {
    expect(safeNextPath('/oauth/consent?req=abc')).toBe('/oauth/consent?req=abc');
    expect(safeNextPath('/settings')).toBe('/settings');
    const encoded = '/projects/p1/files/f1?ad=Kap%C4%B1%20%26%20Zil#satir-2';
    expect(safeNextPath(encoded)).toBe(encoded);
    const form = '/projects/new?name=Kap%C4%B1%20%26%20Zil&plan_draft=pd-1';
    expect(safeNextPath(form)).toBe(form);
  });
  it('falls back to /projects for anything else', () => {
    for (const v of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', 'settings',
      '/\t/evil.example', '/\n/evil.example', '\t//evil.example', '/.//evil.example', '/a/..//evil.example']) {
      expect(safeNextPath(v)).toBe('/projects');
    }
  });
});
