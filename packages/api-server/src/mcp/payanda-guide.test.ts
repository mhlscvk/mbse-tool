import { describe, it, expect } from 'vitest';
import { PAYANDA_CORE_SYSML } from '@systemodel/shared-types';
import { PAYANDA_GUIDE, PAYANDA_WRITE_HINT } from './payanda-guide.js';
import { PAYANDA_METADATA_ALLOWLIST } from '../config/constants.js';

describe('Payanda guide for MCP clients', () => {
  it('names only definitions the shared PayandaCore library has', () => {
    for (const name of ['PayandaItem', 'LifecycleState', 'MekanikParca', 'ElektronikKart', 'YazilimBileseni']) {
      expect(PAYANDA_GUIDE).toContain(name);
      expect(PAYANDA_CORE_SYSML).toMatch(new RegExp(`def ${name}\\b`));
    }
  });

  it('tells write tools that discipline comes from specialization', () => {
    for (const name of ['MekanikParca', 'ElektronikKart', 'YazilimBileseni']) {
      expect(PAYANDA_WRITE_HINT).toContain(`:> ${name}`);
    }
    expect(PAYANDA_GUIDE).toMatch(/There is no discipline attribute/);
  });

  it('recommends decomposition with definitions the shared library has', () => {
    for (const name of ['Kademe', 'KademeTuru', 'Mekanizma', 'DogrulamaYontemi']) {
      expect(PAYANDA_GUIDE).toContain(name);
      expect(PAYANDA_CORE_SYSML).toMatch(new RegExp(`def ${name}\\b`));
    }
    for (const literal of ['sistemlerSistemi', 'sistem', 'altSistem', 'bilesen']) {
      expect(PAYANDA_CORE_SYSML).toMatch(new RegExp(`\\b${literal};`));
    }
    expect(PAYANDA_GUIDE).toMatch(/7 ± 2/);
    expect(PAYANDA_WRITE_HINT).toMatch(/:> Mekanizma/);
    expect(PAYANDA_GUIDE).toMatch(/never blocks a write/);
  });

  it('leaves revision and lifecycle to Payanda (they are on the write-back allowlist)', () => {
    expect(JSON.stringify(PAYANDA_METADATA_ALLOWLIST)).toMatch(/revision/);
    expect(PAYANDA_GUIDE).toMatch(/do not edit them afterwards/);
  });
});
