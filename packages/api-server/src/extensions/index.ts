/**
 * The one way the core reaches extension code (rules and tools that belong to another platform).
 * Everything of Payanda's is under ./payanda; boundary.test.ts keeps it there.
 */
export { payandaFor as extensionDiagnostics } from './payanda/diagnostics.js';
export { linkedGate, gateNotes, type LinkedGate } from './payanda/gate.js';
export { type PayandaDiagnostic } from './payanda/checks.js';
export { DISCIPLINES } from './payanda/checks.js';
export {
  DISCIPLINE_DEF, LIBRARY_IMPORT, LIBRARY_IMPORTS, LIBRARY_IMPORT_LINE, itemMark, reservePartNumber,
} from './payanda/marks.js';
