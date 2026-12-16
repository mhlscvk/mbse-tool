import { describe, it, expect } from 'vitest';
import { PAYANDA_CORE_SYSML } from '@systemodel/shared-types';
import { PAYANDA_GUIDE } from './payanda-guide.js';
import { PAYANDA_METADATA_ALLOWLIST } from '../config/constants.js';

describe('Payanda guide for MCP clients', () => {
  it('names only definitions the shared PayandaCore library has', () => {
    for (const name of ['PayandaItem', 'LifecycleState', 'MekanikParca', 'ElektronikKart', 'YazilimBileseni']) {
      expect(PAYANDA_GUIDE).toContain(name);
      expect(PAYANDA_CORE_SYSML).toMatch(new RegExp(`def ${name}\\b`));
    }
  });

  it('leaves revision and lifecycle to Payanda (they are on the write-back allowlist)', () => {
    expect(JSON.stringify(PAYANDA_METADATA_ALLOWLIST)).toMatch(/revision/);
    expect(PAYANDA_GUIDE).toMatch(/do not edit them afterwards/);
  });
});
