import { describe, it, expect } from 'vitest';
import { SYSML_KEYWORDS } from './sysml-keywords.js';

describe('SYSML_KEYWORDS', () => {
  it('has the keywords that were missing from the highlighter', () => {
    for (const k of ['requirement', 'constraint', 'allocate', 'to', 'by', 'satisfy', 'enum', 'calc', 'occurrence', 'true', 'false']) {
      expect(SYSML_KEYWORDS).toContain(k);
    }
  });

  it('is lowercase, unique and SysML v2 only', () => {
    expect(new Set(SYSML_KEYWORDS).size).toBe(SYSML_KEYWORDS.length);
    for (const k of SYSML_KEYWORDS) expect(k).toMatch(/^[a-z]+$/);
    expect(SYSML_KEYWORDS).not.toContain('concurrent'); // not a SysML v2 keyword
  });
});
