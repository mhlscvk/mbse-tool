import { describe, it, expect } from 'vitest';
import { parseSysMLText } from './sysml-text-parser.js';
import { extractPackageSymbols } from '../diagnostics/project-diagnostics.js';

const MODEL = `package Q {
  private import PayandaCore::*;
  part def Kutu :> MekanikParca {
    @PayandaItem { partNumber = "Q-1"; revision = "A"; lifecycle = LifecycleState::draft; }
  }
  part def Kart :> PayandaCore::ElektronikKart;
}`;

const messages = (src: string, options = {}) => parseSysMLText('file:///q.sysml', src, options).diagnostics.map(d => d.message);

describe('PayandaCore as a built-in library', () => {
  it('resolves a project that uses PayandaCore without a copy of it', () => {
    expect(messages(MODEL)).toEqual([]);
  });

  it('is not used by files that do not mention it', () => {
    expect(messages('package Q { part def Kutu :> MekanikParca; }')).toEqual([
      "Unknown type: 'MekanikParca' is not defined",
    ]);
  });

  it('a sibling file that declares PayandaCore takes precedence', () => {
    const sibling = extractPackageSymbols('library package PayandaCore { abstract part def MekanikParca; }');
    expect(messages(MODEL, { externalPackages: sibling })).toEqual([
      "Unknown type: 'PayandaCore::ElektronikKart' is not defined",
    ]);
  });
});
