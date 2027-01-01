import * as fileOps from '../services/file-ops.js';
import { prisma } from '../db.js';
import { assertProjectAccess } from '../lib/auth-helpers.js';
import { contentVersion } from '../lib/content-version.js';
import { AppError } from '../lib/errors.js';
import { sharedProjectsFor } from '../services/project-share-ops.js';

/** Canonical tool definitions — provider-agnostic JSON Schema format */
export const AI_TOOLS = [
  {
    name: 'list_projects',
    description: 'List all SysML projects owned by the user',
    parameters: { type: 'object' as const, properties: {}, required: [] as string[] },
  },
  {
    name: 'list_files',
    description: 'List all SysML files in a project',
    parameters: {
      type: 'object' as const,
      properties: { projectId: { type: 'string', description: 'The project ID' } },
      required: ['projectId'],
    },
  },
  {
    name: 'read_file',
    description: 'Read the content of a SysML file with line numbers',
    parameters: {
      type: 'object' as const,
      properties: { fileId: { type: 'string', description: 'The file ID' } },
      required: ['fileId'],
    },
  },
  {
    name: 'update_file',
    description: 'Replace the entire content of a SysML file',
    parameters: {
      type: 'object' as const,
      properties: {
        fileId: { type: 'string', description: 'The file ID' },
        content: { type: 'string', description: 'New SysML content (replaces entire file)' },
      },
      required: ['fileId', 'content'],
    },
  },
  {
    name: 'apply_edit',
    description: 'Apply a precise text edit using 1-based line/column positions',
    parameters: {
      type: 'object' as const,
      properties: {
        fileId: { type: 'string', description: 'The file ID' },
        startLine: { type: 'number', description: '1-based start line' },
        startColumn: { type: 'number', description: '1-based start column' },
        endLine: { type: 'number', description: '1-based end line (inclusive)' },
        endColumn: { type: 'number', description: '1-based end column (exclusive)' },
        newText: { type: 'string', description: 'Replacement text (empty to delete)' },
      },
      required: ['fileId', 'startLine', 'startColumn', 'endLine', 'endColumn', 'newText'],
    },
  },
  {
    name: 'search_files',
    description: 'Search for text across all SysML files in a project',
    parameters: {
      type: 'object' as const,
      properties: {
        projectId: { type: 'string', description: 'The project ID' },
        query: { type: 'string', description: 'Text to search for (case-insensitive)' },
      },
      required: ['projectId', 'query'],
    },
  },
];

/** File id → the version the model has seen in this chat request; a write on another version is refused. */
export type SeenVersions = Map<string, string>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function executeToolCall(userId: string, toolName: string, args: Record<string, any>, userRole?: string, seen: SeenVersions = new Map()): Promise<{ result: string; isError: boolean }> {
  try {
    switch (toolName) {
      case 'list_projects': {
        // Include user-owned, system, and startup projects the user has access to
        const ownProjects = await prisma.project.findMany({
          where: { ownerId: userId },
          orderBy: { updatedAt: 'desc' },
          include: { _count: { select: { files: true } } },
        });
        const systemProjects = await prisma.project.findMany({
          where: { isSystem: true },
          orderBy: { updatedAt: 'desc' },
          include: { _count: { select: { files: true } } },
        });
        const startupMemberships = await prisma.startupMember.findMany({
          where: { userId },
          select: { startupId: true },
        });
        const startupProjects = startupMemberships.length > 0
          ? await prisma.project.findMany({
              where: { startupId: { in: startupMemberships.map(m => m.startupId) }, projectType: 'STARTUP' },
              orderBy: { updatedAt: 'desc' },
              include: { _count: { select: { files: true } } },
            })
          : [];
        const sharedIds = [...(await sharedProjectsFor(userId)).keys()];
        const sharedProjects = sharedIds.length > 0
          ? await prisma.project.findMany({
              where: { id: { in: sharedIds }, projectType: 'USER' },
              orderBy: { updatedAt: 'desc' },
              include: { _count: { select: { files: true } } },
            })
          : [];
        // Deduplicate by id
        const seen = new Set<string>();
        const all = [...ownProjects, ...systemProjects, ...startupProjects, ...sharedProjects].filter(p => {
          if (seen.has(p.id)) return false;
          seen.add(p.id);
          return true;
        });
        return { result: JSON.stringify(all.map((p: { id: string; name: string; description: string | null; _count: { files: number } }) => ({ id: p.id, name: p.name, description: p.description, fileCount: p._count.files }))), isError: false };
      }

      case 'list_files': {
        const access = await assertProjectAccess(args.projectId, userId, userRole);
        if (!access.allowed) return { result: 'Error: Project not found or access denied', isError: true };
        const files = await fileOps.listFiles(args.projectId);
        return { result: JSON.stringify(files), isError: false };
      }

      case 'read_file': {
        const file = await fileOps.readFileWithAccessCheck(args.fileId, userId, userRole);
        seen.set(file.id, contentVersion(file.content));
        const lines = file.content.split('\n');
        const numbered = lines.map((l: string, i: number) => `${String(i + 1).padStart(4, ' ')} | ${l}`).join('\n');
        return { result: `File: ${file.name} (${lines.length} lines)\n\n${numbered}`, isError: false };
      }

      case 'update_file': {
        await fileOps.readFileWithWriteCheck(args.fileId, userId, userRole);
        const updated = await fileOps.updateFileContent(args.fileId, args.content as string, userId, 'ai_chat', seen.get(args.fileId));
        seen.set(args.fileId, contentVersion(args.content as string));
        return { result: `File "${updated.name}" updated (${updated.size} bytes)`, isError: false };
      }

      case 'apply_edit': {
        const { error, version } = await fileOps.applyEdit(
          args.fileId, args.startLine, args.startColumn,
          args.endLine, args.endColumn, args.newText, userId, 'ai_chat', userRole,
          { baseVersion: seen.get(args.fileId) },
        );
        if (error) return { result: error, isError: true };
        if (version) seen.set(args.fileId, version);
        return { result: 'Edit applied successfully', isError: false };
      }

      case 'search_files': {
        const sAccess = await assertProjectAccess(args.projectId, userId, userRole);
        if (!sAccess.allowed) return { result: 'Error: Project not found or access denied', isError: true };
        const matches = await fileOps.searchFiles(args.projectId, args.query as string);
        if (!matches.length) return { result: `No matches for "${args.query}"`, isError: false };
        return { result: matches.map(m => `${m.fileName}:${m.line} — ${m.text}`).join('\n'), isError: false };
      }

      default:
        return { result: `Unknown tool: ${toolName}`, isError: true };
    }
  } catch (err) {
    if (err instanceof AppError && err.status === 409) {
      return { result: 'Error: The file has changed since you read it; nothing was saved. Read it again with read_file, then make the change on the new content', isError: true };
    }
    return { result: `Tool error: ${err instanceof Error ? err.message : String(err)}`, isError: true };
  }
}
