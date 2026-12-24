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

  it('describes architecture levels with definitions the shared library has (decision 2026-12-18)', () => {
    for (const name of ['ArchitectureLevel', 'ArchitectureLevelKind']) {
      expect(PAYANDA_GUIDE).toContain(name);
      expect(PAYANDA_CORE_SYSML).toMatch(new RegExp(`def ${name}\\b`));
    }
    for (const literal of ['functional', 'logical', 'physical']) {
      expect(PAYANDA_CORE_SYSML).toMatch(new RegExp(`enum ${literal};`));
    }
    expect(PAYANDA_GUIDE).toContain('ArchitectureLevelKind::logical');
    expect(PAYANDA_GUIDE).toContain('ArchitectureLevelKind::functional');
    expect(PAYANDA_GUIDE).toMatch(/never by renaming/);
    expect(PAYANDA_GUIDE).toMatch(/only at the physical level/);
    expect(PAYANDA_WRITE_HINT).toMatch(/never by renaming/);
  });

  it('sends the client to get_next_steps and keeps process rules soft', () => {
    for (const text of [PAYANDA_GUIDE, PAYANDA_WRITE_HINT]) expect(text).toContain('get_next_steps');
    expect(PAYANDA_GUIDE).toMatch(/ask_user/);
    expect(PAYANDA_GUIDE).toMatch(/human_only/);
    expect(PAYANDA_GUIDE).toMatch(/warnings and next steps, not locks/);
    expect(PAYANDA_WRITE_HINT).toMatch(/never locks/);
    expect(PAYANDA_GUIDE).toMatch(/get_architecture_levels/);
  });

  it('shows only non-significant part numbers, as next_part_number gives them (decision 2026-12-18)', () => {
    const numbers = [...`${PAYANDA_GUIDE}${PAYANDA_WRITE_HINT}`.matchAll(/partNumber = "([^"]+)"/g)].map((m) => m[1]);
    expect(numbers.length).toBeGreaterThan(0);
    for (const pn of numbers) expect(pn).toMatch(/^PYD-[1-9][0-9]{5}$/);
    expect(PAYANDA_GUIDE).toMatch(/non-significant/);
    expect(PAYANDA_WRITE_HINT).toMatch(/non-significant/);
  });

  it('leaves revision and lifecycle to Payanda (they are on the write-back allowlist)', () => {
    expect(JSON.stringify(PAYANDA_METADATA_ALLOWLIST)).toMatch(/revision/);
    expect(PAYANDA_GUIDE).toMatch(/do not edit them afterwards/);
  });

  it('tells the agent to read what it wrote with min_commit', () => {
    expect(PAYANDA_GUIDE).toMatch(/min_commit/);
    expect(PAYANDA_GUIDE).toMatch(/ready: false/);
  });
});
