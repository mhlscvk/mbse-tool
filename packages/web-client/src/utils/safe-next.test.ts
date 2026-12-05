import { describe, it, expect } from 'vitest';
import { safeNextPath } from './safe-next.js';

describe('safeNextPath', () => {
  it('keeps paths on this site', () => {
    expect(safeNextPath('/oauth/consent?req=abc')).toBe('/oauth/consent?req=abc');
    expect(safeNextPath('/settings')).toBe('/settings');
  });
  it('falls back to /projects for anything else', () => {
    for (const v of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', 'settings']) {
      expect(safeNextPath(v)).toBe('/projects');
    }
  });
});
