/**
 * PayandaCore as a built-in library of the Systemodel parser: a file that
 * imports or names `PayandaCore` resolves `@PayandaItem`, `MekanikParca` and
 * the rest without a copy of PayandaCore in its project (the SysML Pilot gets
 * the same library from api-server, `withPayandaCore`). A project file that
 * declares PayandaCore itself, or sibling files that do, take precedence.
 */
import { PAYANDA_CORE_SYSML } from '@systemodel/shared-types';
import { extractPackageSymbols, type ExternalPackages } from '../diagnostics/project-diagnostics.js';

let cache: ExternalPackages | undefined;
let building = false;

/** PayandaCore's definitions, as sibling-file packages (built once). */
export function payandaCorePackages(): ExternalPackages {
  if (cache) return cache;
  if (building) return Object.create(null);
  building = true;
  try {
    cache = extractPackageSymbols(PAYANDA_CORE_SYSML);
  } finally {
    building = false;
  }
  return cache;
}
