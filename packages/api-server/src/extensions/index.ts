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
  LEVELS, LEVEL_MARK, LEVEL_VALUE, ITEM_MARK, levelMark, type Level,
} from './payanda/marks.js';
export { renameNote } from './payanda/rename.js';
export { removalState, recordsIn, STATE_SOURCE_NOTE } from './payanda/removal.js';
export { checkVerification, renderDef as renderVerificationDef } from './payanda/verification.js';
