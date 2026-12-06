/**
 * Project-level diagnostics: run the editor's parser over one file while
 * resolving `import <SiblingPackage>::...` against definitions declared in the
 * project's other files.
 *
 * Used by api-server's MCP/AI `get_diagnostics` / `validate_content` tools via
 * the `/internal/diagnostics` endpoint. Diagnostics are exactly the ones the
 * editor shows for a file, plus cross-file name resolution.
 */
import type { DiagramDiagnostic, SysMLNode } from '@systemodel/shared-types';
import { parseSysMLText, stripShortNames, type StdlibEntry } from '../parser/sysml-text-parser.js';

export interface ProjectFileInput {
  name: string;
  content: string;
}

export type ExternalPackages = Record<string, Record<string, StdlibEntry>>;

export interface FileDiagnostics {
  name: string;
  diagnostics: DiagramDiagnostic[];
}

/** Zero-based (line, character) → comparable number. */
function pos(line: number, character: number): number {
  return line * 1_000_000 + character;
}

function contains(outer: SysMLNode, inner: SysMLNode): boolean {
  if (!outer.range || !inner.range) return false;
  const os = pos(outer.range.start.line, outer.range.start.character);
  const oe = pos(outer.range.end.line, outer.range.end.character);
  const is = pos(inner.range.start.line, inner.range.start.character);
  const ie = pos(inner.range.end.line, inner.range.end.character);
  return os <= is && ie <= oe && !(os === is && oe === ie);
}

/** Null-prototype map so user-chosen names like `constructor` can't hit Object.prototype. */
function dict<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/**
 * Extract the definitions each top-level package of `content` exposes.
 * Nested-package definitions are flattened into their top-level package, which
 * matches how the parser resolves `import Top::Nested::*` (by first segment).
 */
export function extractPackageSymbols(content: string): ExternalPackages {
  const result: ExternalPackages = dict();
  const { model } = parseSysMLText('symbols.sysml', content);
  const packages = model.nodes.filter(n => n.kind === 'Package');
  const topLevel = packages.filter(p => !packages.some(o => o !== p && contains(o, p)));
  if (topLevel.length === 0) return result;

  const definitions = model.nodes.filter(n =>
    n.kind.endsWith('Definition') && !n.id.startsWith('stdlib') && n.range,
  );

  for (const pkg of topLevel) {
    const entries = result[pkg.name] ?? (result[pkg.name] = dict<StdlibEntry>());
    for (const def of definitions) {
      // A file with a single top-level package owns every definition in it.
      if (topLevel.length === 1 || contains(pkg, def)) {
        if (!entries[def.name]) entries[def.name] = { kind: def.kind };
      }
    }
  }

  // Short names (`part def <'PWR-001'> PowerReq;`) are exported alongside the
  // declared name, so `part p : 'PWR-001';` resolves in importing files too.
  const { shortNames } = stripShortNames(content);
  for (const [short, declared] of shortNames) {
    for (const pkgName of Object.keys(result)) {
      const entries = result[pkgName];
      if (entries[declared] && !entries[short]) entries[short] = entries[declared];
    }
  }
  return result;
}

export function mergePackageSymbols(target: ExternalPackages, source: ExternalPackages): void {
  for (const pkgName of Object.keys(source)) {
    const entries = target[pkgName] ?? (target[pkgName] = dict<StdlibEntry>());
    for (const defName of Object.keys(source[pkgName])) {
      if (!entries[defName]) entries[defName] = source[pkgName][defName];
    }
  }
}

/**
 * Diagnose every file of a project, each resolved against the other files'
 * packages. Files are processed in input order; `onlyNames` restricts which
 * files get diagnostics (symbols are still collected from all files).
 */
export function diagnoseProject(files: ProjectFileInput[], onlyNames?: Set<string>): FileDiagnostics[] {
  const symbolsByFile = files.map(f => extractPackageSymbols(f.content));
  const out: FileDiagnostics[] = [];

  files.forEach((file, i) => {
    if (onlyNames && !onlyNames.has(file.name)) return;
    const external: ExternalPackages = dict();
    symbolsByFile.forEach((symbols, j) => { if (j !== i) mergePackageSymbols(external, symbols); });
    const { diagnostics } = parseSysMLText(`file:///${file.name}`, file.content, { externalPackages: external });
    out.push({ name: file.name, diagnostics });
  });

  return out;
}
