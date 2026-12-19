import { describe, it, expect } from 'vitest';
import { parseSysMLText } from './sysml-text-parser.js';

// Two definitions that each redefine a same-named feature used to get the same
// edge id (`redefinition__sil_sil`); the viewer keys routes by edge id, so one
// edge was drawn twice and the other never.
describe('redefinition edge ids', () => {
  it('gives every redefinition edge its own id', () => {
    const r = parseSysMLText('test://t', `package P {
      part def Silindir;
      part def Motor { part sil : Silindir[4..6]; }
      part def KucukMotor :> Motor { part redefines sil[4]; }
      part def BuyukMotor :> Motor { part redefines sil[6]; }
    }`);
    const redefs = r.model.connections.filter(c => c.kind === 'redefinition');
    expect(redefs.length).toBe(2);
    expect(new Set(redefs.map(c => c.id)).size).toBe(2);
  });

  it('gives edges of same-named members in different owners distinct ids', () => {
    const r = parseSysMLText('test://t', `package P {
      part def Real2;
      part def A { part x : Real2; }
      part def B { part x : Real2; }
    }`);
    const ids = r.model.connections.map(c => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
