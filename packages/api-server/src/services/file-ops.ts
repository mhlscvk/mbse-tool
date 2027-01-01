import { prisma } from '../db.js';
import { projectChanged } from './project-change.js';
import { mcpEvents } from '../mcp/events.js';
import {
  MAX_FILE_BYTES,
  MAX_FILE_NAME_LENGTH,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEARCH_RESULTS,
  MAX_SEARCH_FILES,
  MAX_LINE_PREVIEW_LENGTH,
  DIAGRAM_CONTEXT_MAX_BYTES, DIAGRAM_CONTEXT_MAX_FILES,
} from '../config/constants.js';
import { NotFound, BadRequest, PayloadTooLarge, Forbidden, Conflict, FileChanged } from '../lib/errors.js';
import { contentVersion } from '../lib/content-version.js';
import { generateFileDisplayId } from '../lib/id-generator.js';

// ── Pure business logic — no Express, no MCP SDK ─────────────────────────────

/**
 * Normalize a file name to always end with exactly one `.sysml` extension.
 * - Trims whitespace
 * - Strips any existing extension(s)
 * - Appends `.sysml` (lowercase)
 * - Handles edge cases: multiple dots, uppercase variants, double extensions
 */
export function normalizeSysMLFileName(name: string): string {
  let base = name.trim();
  // Strip dangerous chars first
  base = base.replace(/[\\/\0]/g, '');
  if (!base) return '';

  // Repeatedly strip extensions until only the base name remains
  // This handles: "file.sysml.txt" → "file.sysml" → "file"
  //               "file.SYSML" → "file"
  //               "file.txt" → "file"
  let prev = '';
  while (prev !== base) {
    prev = base;
    base = base.replace(/\.sysml$/i, '');
    // Strip any other extension (last .xxx)
    const dotIdx = base.lastIndexOf('.');
    if (dotIdx > 0 && dotIdx < base.length - 1) {
      base = base.slice(0, dotIdx);
    }
  }
  // Remove leading dots (hidden file names like ".file")
  base = base.replace(/^\.+/, '');

  if (!base) return '';
  return base + '.sysml';
}

export function sanitizeFileName(name: string): string {
  const normalized = normalizeSysMLFileName(name);
  if (!normalized) throw BadRequest('Invalid file name', 'file_name_invalid');
  // Ensure truncation preserves .sysml extension
  if (normalized.length <= MAX_FILE_NAME_LENGTH) return normalized;
  const base = normalized.slice(0, MAX_FILE_NAME_LENGTH - 6); // leave room for .sysml
  return base + '.sysml';
}

/** Extract the base name from a .sysml filename (strip extension) */
export function extractBaseName(fileName: string): string {
  return fileName.replace(/\.sysml$/i, '').trim() || 'untitled';
}

/** Check if a name is a valid SysML v2 identifier (no quoting needed) */
export function isValidSysMLIdentifier(name: string): boolean {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name);
}

/** Format a name for use in a SysML package declaration (quote if needed) */
export function formatSysMLPackageName(name: string): string {
  const base = name.trim() || 'untitled';
  return isValidSysMLIdentifier(base) ? base : `'${base}'`;
}

/** Generate a root package block for initial file content */
export function generateRootPackage(fileName: string): string {
  const base = extractBaseName(fileName);
  const pkgName = formatSysMLPackageName(base);
  return `package ${pkgName} {\n  // SysML v2 model\n}\n`;
}

/**
 * Update the root package name in file content when a file is renamed.
 * Only updates if the content starts with `package <oldName>` pattern.
 * Returns null if no safe update can be made.
 */
export function updateRootPackageName(content: string, oldFileName: string, newFileName: string): string | null {
  const oldBase = extractBaseName(oldFileName);
  const newBase = extractBaseName(newFileName);
  if (oldBase === newBase) return null; // no change needed

  const oldPkg = formatSysMLPackageName(oldBase);
  const newPkg = formatSysMLPackageName(newBase);

  // Match root package declaration at the start of the file (with optional leading whitespace/comments)
  const rootPkgPattern = new RegExp(
    `^(\\s*(?:\\/\\/[^\\n]*\\n\\s*)*)package\\s+${escapeRegExp(oldPkg)}\\s*\\{`,
    'm',
  );

  if (!rootPkgPattern.test(content)) return null; // can't safely update

  return content.replace(rootPkgPattern, `$1package ${newPkg} {`);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function assertContentSize(content: string): number {
  const size = Buffer.byteLength(content, 'utf8');
  if (size > MAX_FILE_BYTES) {
    throw PayloadTooLarge(`Content exceeds ${MAX_FILE_BYTES} byte limit`);
  }
  return size;
}

export async function listFiles(projectId: string) {
  return prisma.sysMLFile.findMany({
    where: { projectId },
    select: { id: true, name: true, size: true, createdAt: true, updatedAt: true },
  });
}

/** The project's other files with their text, in one answer: what the diagram service needs to resolve imports. */
export async function siblingContents(projectId: string, fileId: string) {
  const others = await prisma.sysMLFile.findMany({
    where: { projectId, id: { not: fileId } }, select: { id: true, size: true }, orderBy: { name: 'asc' }, take: DIAGRAM_CONTEXT_MAX_FILES,
  });
  const ids: string[] = [];
  let total = 0;
  for (const f of others) {
    total += f.size;
    if (total > DIAGRAM_CONTEXT_MAX_BYTES) break;
    ids.push(f.id);
  }
  return prisma.sysMLFile.findMany({ where: { id: { in: ids } }, select: { name: true, content: true }, orderBy: { name: 'asc' } });
}

export async function getFile(fileId: string, projectId: string) {
  const file = await prisma.sysMLFile.findFirst({
    where: { id: fileId, projectId },
  });
  if (!file) throw NotFound('File');
  return file;
}

/**
 * Read a file after verifying the user has access to its project.
 * Supports all project types: USER (owner), STARTUP (member), SYSTEM (all).
 * Pass userRole when available for admin access.
 */
export async function readFileWithAccessCheck(fileId: string, userId: string, userRole?: string) {
  const file = await prisma.sysMLFile.findUnique({
    where: { id: fileId },
    include: { project: true },
  });
  if (!file) throw NotFound('File');

  const { assertProjectAccess } = await import('../lib/auth-helpers.js');
  const access = await assertProjectAccess(file.projectId, userId, userRole);
  if (!access.allowed) throw NotFound('File');
  return file;
}

/** Like readFileWithAccessCheck, but the user must also be allowed to write the file. */
export async function readFileWithWriteCheck(fileId: string, userId: string, userRole?: string) {
  const file = await prisma.sysMLFile.findUnique({
    where: { id: fileId },
    include: { project: true },
  });
  if (!file) throw NotFound('File');

  const { assertProjectAccess, assertWriteAccess } = await import('../lib/auth-helpers.js');
  const access = await assertProjectAccess(file.projectId, userId, userRole);
  if (!access.allowed) throw NotFound('File');
  assertWriteAccess(access);
  return file;
}

/** @deprecated Use readFileWithAccessCheck — this only checks project ownership, not startup membership */
export async function readFileWithOwnerCheck(fileId: string, userId: string) {
  return readFileWithAccessCheck(fileId, userId);
}

/**
 * Least-privilege policy for agent sources.
 * - Delete: blocked for every agent source (`mcp`, `ai_chat`).
 * - Create: blocked for `ai_chat`; allowed for `mcp` **only** into a personal
 *   (USER) project the caller owns, and never over an existing file name.
 */
const CREATE_BLOCKED_SOURCES: ReadonlySet<string> = new Set(['ai_chat']);
const DELETE_BLOCKED_SOURCES: ReadonlySet<string> = new Set(['mcp', 'ai_chat']);

/**
 * Agent-write ownership rule (MCP): the project must be a personal USER
 * project owned by the caller. SYSTEM projects (even admin-owned ones) and
 * STARTUP projects are not writable from MCP. Throws NotFound when the
 * project is not visible to the caller at all, Forbidden otherwise.
 */
export async function assertOwnedPersonalProject(projectId: string, userId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, ownerId: true, isSystem: true, projectType: true },
  });
  if (!project) throw NotFound('Project');
  if (project.ownerId !== userId || project.isSystem || project.projectType !== 'USER') {
    throw Forbidden('MCP can only write to your own personal projects');
  }
  return project;
}

/** File variant of {@link assertOwnedPersonalProject}. */
export async function assertOwnedPersonalFile(fileId: string, userId: string) {
  const file = await prisma.sysMLFile.findUnique({ where: { id: fileId }, select: { id: true, projectId: true } });
  if (!file) throw NotFound('File');
  await assertOwnedPersonalProject(file.projectId, userId);
  return file;
}

export async function createFile(
  projectId: string,
  name: string,
  content: string,
  userId: string,
  source?: 'mcp' | 'ai_chat' | 'rest',
) {
  if (source && CREATE_BLOCKED_SOURCES.has(source)) {
    throw BadRequest('File creation is not permitted from this context');
  }
  const safeName = sanitizeFileName(name);
  const size = assertContentSize(content);
  if (source === 'mcp') {
    // Defense in depth: enforced here, not only in the MCP tool handler.
    await assertOwnedPersonalProject(projectId, userId);
    const existing = await prisma.sysMLFile.findFirst({ where: { projectId, name: safeName }, select: { id: true } });
    if (existing) throw Conflict(`A file named "${safeName}" already exists in this project`, 'file_name_taken', { name: safeName });
  }
  const displayId = generateFileDisplayId();
  const file = await prisma.sysMLFile.create({
    data: { name: safeName, content, size, projectId, displayId },
  });
  mcpEvents.emitFileChange({ fileId: file.id, userId, action: 'created', source });
  const commitId = await projectChanged(projectId, { source, userId, note: `create ${safeName}` });
  return Object.assign(file, { commitId });
}

/**
 * Writes only over the version the caller read, else 409 with the version the file has now. The write compares the
 * content itself, so of two saves at the same time only one succeeds. Content the file already has is not written again.
 */
async function replaceVersion(fileId: string, content: string, size: number, baseVersion: string) {
  return prisma.$transaction(async (tx) => {
    const read = async () => {
      const file = await tx.sysMLFile.findUnique({ where: { id: fileId } });
      if (!file) throw NotFound('File');
      return file;
    };
    const current = await read();
    if (current.content === content) return { file: current, written: false }; // e.g. a save whose answer was lost
    if (contentVersion(current.content) !== baseVersion) throw FileChanged(contentVersion(current.content));
    const { count } = await tx.sysMLFile.updateMany({ where: { id: fileId, content: current.content }, data: { content, size } });
    const file = await read();
    if (count !== 1) throw FileChanged(contentVersion(file.content));
    return { file, written: true };
  });
}

/** Without `baseVersion` the content is replaced whatever it is. */
export async function updateFileContent(
  fileId: string,
  content: string,
  userId: string,
  source?: 'mcp' | 'ai_chat' | 'rest',
  baseVersion?: string,
) {
  const size = assertContentSize(content);
  const { file: updated, written } = baseVersion === undefined
    ? { file: await prisma.sysMLFile.update({ where: { id: fileId }, data: { content, size } }), written: true }
    : await replaceVersion(fileId, content, size, baseVersion);
  if (written) mcpEvents.emitFileChange({ fileId, userId, action: 'updated', source });
  // Unchanged content gives the commit the project already has.
  const commitId = await projectChanged(updated.projectId, { source, userId, note: `update ${updated.name}` });
  return Object.assign(updated, { commitId });
}

/**
 * Saves changes to several files of one project in one transaction and one
 * SysML v2 API commit (the structural MCP tools). Each file is written only if
 * its content is still `expected` (the content the write gate checked);
 * otherwise nothing is saved and a 409 is thrown.
 */
export async function updateFilesContent(
  projectId: string,
  changes: readonly { fileId: string; content: string; expected: string }[],
  userId: string,
  source: 'mcp' | 'ai_chat' | 'rest',
  note: string,
) {
  for (const c of changes) assertContentSize(c.content);
  await prisma.$transaction(async (tx) => {
    for (const c of changes) {
      const { count } = await tx.sysMLFile.updateMany({
        where: { id: c.fileId, projectId, content: c.expected },
        data: { content: c.content, size: Buffer.byteLength(c.content, 'utf8') },
      });
      if (count !== 1) throw Conflict('A file changed while the change was being checked; nothing was saved. Read it again and retry', 'file_changed');
    }
  });
  for (const c of changes) mcpEvents.emitFileChange({ fileId: c.fileId, userId, action: 'updated', source });
  return projectChanged(projectId, { source, userId, note });
}

export async function renameFile(fileId: string, name: string) {
  const safeName = sanitizeFileName(name);

  // Try to update root package name in file content to match new name
  const existing = await prisma.sysMLFile.findUnique({ where: { id: fileId }, select: { name: true, content: true } });
  const data: { name: string; content?: string; size?: number } = { name: safeName };
  if (existing?.content) {
    const updated = updateRootPackageName(existing.content, existing.name, safeName);
    if (updated !== null) {
      data.content = updated;
      data.size = Buffer.byteLength(updated, 'utf8');
    }
  }

  const renamed = await prisma.sysMLFile.update({ where: { id: fileId }, data });
  await projectChanged(renamed.projectId, { source: 'rest', note: `rename ${renamed.name}` });
  return renamed;
}

export async function deleteFile(fileId: string, userId: string, source?: 'mcp' | 'ai_chat' | 'rest') {
  if (source && DELETE_BLOCKED_SOURCES.has(source)) {
    throw BadRequest('File deletion is not permitted from this context');
  }
  const file = await prisma.sysMLFile.findUnique({ where: { id: fileId } });
  if (!file) throw NotFound('File');
  await prisma.sysMLFile.delete({ where: { id: fileId } });
  mcpEvents.emitFileChange({ fileId, userId, action: 'deleted', source });
  await projectChanged(file.projectId, { source, userId, note: `delete ${file.name}` });
  return file;
}

export async function moveFile(
  fileId: string,
  targetProjectId: string,
  userId: string,
) {
  const before = await prisma.sysMLFile.findUnique({ where: { id: fileId }, select: { projectId: true } });
  const updated = await prisma.sysMLFile.update({
    where: { id: fileId },
    data: { projectId: targetProjectId },
  });
  mcpEvents.emitFileChange({ fileId, userId, action: 'updated' });
  if (before && before.projectId !== targetProjectId) {
    await projectChanged(before.projectId, { source: 'rest', userId, note: `move ${updated.name} out` });
  }
  await projectChanged(targetProjectId, { source: 'rest', userId, note: `move ${updated.name} in` });
  return updated;
}

/**
 * The content after replacing the 1-based range (end column exclusive) with
 * `newText`, or the error that apply_edit reports for a bad range.
 */
export function computeEdit(
  content: string, startLine: number, startColumn: number, endLine: number, endColumn: number, newText: string,
): { content: string } | { error: string } {
  const lines = content.split('\n');
  if (startLine < 1 || endLine > lines.length || startLine > endLine) {
    return { error: `Error: Invalid line range (file has ${lines.length} lines)` };
  }
  const sl = startLine - 1, el = endLine - 1;
  const sc = startColumn - 1, ec = endColumn - 1;
  if (sc < 0 || sc > lines[sl].length) return { error: 'Error: startColumn out of range' };
  if (ec < 0 || ec > lines[el].length) return { error: 'Error: endColumn out of range' };
  if (sl === el && sc > ec) return { error: 'Error: startColumn exceeds endColumn on same line' };
  if (lines.length === 1 && lines[0] === '' && (sc > 0 || ec > 0)) return { error: 'Error: File is empty' };

  const before = lines.slice(0, sl).join('\n') + (sl > 0 ? '\n' : '') + lines[sl].substring(0, sc);
  const after = lines[el].substring(ec) + (el < lines.length - 1 ? '\n' : '') + lines.slice(el + 1).join('\n');
  return { content: before + newText + after };
}

export async function applyEdit(
  fileId: string,
  startLine: number,
  startColumn: number,
  endLine: number,
  endColumn: number,
  newText: string,
  userId: string,
  source?: 'mcp' | 'ai_chat' | 'rest',
  userRole?: string,
  opts: { expectedContent?: string; baseVersion?: string } = {},
) {
  // Verify access before the transaction (assertProjectAccess can't run inside $transaction)
  const { assertProjectAccess } = await import('../lib/auth-helpers.js');
  const check = await prisma.sysMLFile.findUnique({ where: { id: fileId }, include: { project: true } });
  if (!check) return { error: 'Error: File not found or access denied', commitId: null };
  const access = await assertProjectAccess(check.projectId, userId, userRole);
  if (!access.allowed) return { error: 'Error: File not found or access denied', commitId: null };
  if (access.isSystem && !access.isAdmin) return { error: 'Error: System files are read-only', commitId: null };
  if (access.shareRole === 'VIEWER') return { error: 'Error: This project is shared with you read-only', commitId: null };

  let version: string | undefined; // of the text that was written
  const result = await prisma.$transaction(async (tx) => {
    const file = await tx.sysMLFile.findUnique({
      where: { id: fileId },
      include: { project: { select: { ownerId: true } } },
    });
    if (!file) return 'Error: File not found';
    // The MCP write gate checked the edit against this content; refuse if it changed since.
    if (opts.expectedContent !== undefined && file.content !== opts.expectedContent) {
      return 'Error: The file changed while the edit was being checked; read it again and retry';
    }

    // The positions were read from another version: they may point at other text by now.
    if (opts.baseVersion !== undefined && contentVersion(file.content) !== opts.baseVersion) {
      throw FileChanged(contentVersion(file.content));
    }

    const edited = computeEdit(file.content, startLine, startColumn, endLine, endColumn, newText);
    if ('error' in edited) return edited.error;
    const newContent = edited.content;
    const newSize = Buffer.byteLength(newContent, 'utf8');

    if (opts.baseVersion === undefined) {
      await tx.sysMLFile.update({ where: { id: fileId }, data: { content: newContent, size: newSize } });
    } else {
      const { count } = await tx.sysMLFile.updateMany({ where: { id: fileId, content: file.content }, data: { content: newContent, size: newSize } });
      if (count !== 1) throw Conflict('The file changed while it was being edited; nothing was saved', 'file_changed');
    }
    version = contentVersion(newContent);
    return null; // success
  });

  if (result) return { error: result, commitId: null };

  mcpEvents.emitFileChange({ fileId, userId, action: 'updated', source });
  const commitId = await projectChanged(check.projectId, { source, userId, note: `edit ${check.name}` });
  return { error: null, commitId, version };
}

export async function searchFiles(projectId: string, query: string) {
  const q = query.slice(0, MAX_SEARCH_QUERY_LENGTH).toLowerCase();
  const files = await prisma.sysMLFile.findMany({
    where: { projectId },
    select: { id: true, name: true, content: true },
    take: MAX_SEARCH_FILES,
  });

  const matches: { fileName: string; line: number; text: string }[] = [];
  outer: for (const file of files) {
    const lines = file.content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(q)) {
        matches.push({
          fileName: file.name,
          line: i + 1,
          text: lines[i].trim().slice(0, MAX_LINE_PREVIEW_LENGTH),
        });
        if (matches.length >= MAX_SEARCH_RESULTS) break outer;
      }
    }
  }

  return matches;
}
