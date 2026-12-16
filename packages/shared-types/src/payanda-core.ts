/**
 * PayandaCore: the Payanda platform's SysML v2 library (metadata such as
 * `@PayandaItem`, the discipline bases `MekanikParca`, `ElektronikKart`,
 * `YazilimBileseni`). Its source is payanda-platform's ontoloji/PayandaCore.sysml.
 *
 * Every project can use it without a copy of its own: when a project's files
 * refer to `PayandaCore` and none of them declares that package, the parsers
 * (Systemodel's and the SysML Pilot's) see this library as one more file.
 * A project that has its own PayandaCore file keeps using that file.
 */
import { PAYANDA_CORE_SYSML } from './payanda-core.generated.js';

export { PAYANDA_CORE_SYSML };

export const PAYANDA_CORE_PACKAGE = 'PayandaCore';

/**
 * Name of the library when it is sent to a parser as an extra file. A user's
 * file cannot have this name: Systemodel strips every extension and appends
 * `.sysml`, so `PayandaCore.library` becomes `PayandaCore.sysml`.
 */
export const PAYANDA_CORE_FILE_NAME = 'PayandaCore.library.sysml';

const MENTION = /\bPayandaCore\b/;
const DECLARATION = /^[ \t]*(?:(?:public|private|protected)\s+)?(?:standard\s+)?(?:library\s+)?package\s+(?:PayandaCore|'PayandaCore')\s*[{;]/m;

/** Whether this text declares the PayandaCore package itself. */
export function declaresPayandaCore(content: string): boolean {
  return DECLARATION.test(content);
}

/** Whether the files refer to PayandaCore without declaring it (so they need the shared library). */
export function needsPayandaCore(contents: readonly string[]): boolean {
  return contents.some((c) => MENTION.test(c)) && !contents.some(declaresPayandaCore);
}

/** The files plus the shared PayandaCore library when they need it. */
export function withPayandaCore<T extends { name: string; content: string }>(files: readonly T[]): (T | { name: string; content: string })[] {
  if (!needsPayandaCore(files.map((f) => f.content))) return [...files];
  return [...files, { name: PAYANDA_CORE_FILE_NAME, content: PAYANDA_CORE_SYSML }];
}
