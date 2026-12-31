import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { projectUuid } from '../lib/sysml-uuid.js';
import { z } from 'zod';
import { prisma } from '../db.js';
import * as fileOps from '../services/file-ops.js';
import * as diagnosticsOps from '../services/diagnostics-ops.js';
import { checkWrite, gateNote, gateRefusal } from '../services/write-gate.js';
import * as structural from '../services/structural-ops.js';
import * as changes from '../services/structural-changes.js';
import { LEVELS } from '../extensions/index.js';
import { createUserProject } from '../services/project-ops.js';
import { refusalText } from '../services/common-errors.js';
import { resolveProjectRef } from '../services/project-ref.js';
import { sharedProjectsFor } from '../services/project-share-ops.js';
import { assertProjectAccess } from '../lib/auth-helpers.js';
import { contentVersion } from '../lib/content-version.js';
import { FileChanged } from '../lib/errors.js';
import { fileVersion } from '../config/schemas.js';
import * as sysmlApi from '../services/sysml-api.js';
import { commitParseStatus } from '../services/sysml-commits.js';
import { extensionGuide, EXTENSION_WRITE_HINT } from '../extensions/mcp.js';
import { SYSML_REFERENCE } from './resources.js';
import { MCP_SYSML_API_DEFAULT_PAGE_SIZE, MCP_SYSML_API_MAX_CHARS } from '../config/constants.js';

/** Helper to build MCP text content response */
function mcpText(text: string, isError = false) {
  return { content: [{ type: 'text' as const, text }], ...(isError ? { isError: true } : {}) };
}

function mcpJson(value: unknown) {
  return mcpText(JSON.stringify(value, null, 2));
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const PROJECT_ID = 'The project: its id, its SysML v2 API id (sysmlProjectId) or its exact name';

/** Appended to write-tool responses: the SysML v2 API commit this write produced. */
async function commitBlock(commitId: string | null | undefined): Promise<string> {
  if (!commitId) return '';
  // Read the real status: a write that changed nothing returns the existing head, often parsed already.
  const parseStatus = await commitParseStatus(commitId);
  return `\n\nSysML v2 API commit:\n${JSON.stringify({ commitId, parseStatus }, null, 2)}`
    + (parseStatus === 'pending'
      ? '\nParsing runs in the background; check it with sysml_api_get /projects/{projectId}/commits/{commitId}.'
      : '');
}

/** Appended to write-tool responses: post-write summary + first diagnostics. */
async function diagnosticsBlock(fileId: string, fileName: string, projectId: string): Promise<string> {
  const block = await diagnosticsOps.writeDiagnosticsSummary(fileId, fileName, projectId);
  return `\n\nDiagnostics after write:\n${JSON.stringify(block, null, 2)}`;
}

/** Appended to the write-tool descriptions. */
const WRITE_GATE_NOTE = ' Before saving, the change is checked with the Systemodel parser and the SysML Pilot: a write that '
  + 'would add an error to the model is refused and nothing is saved; the response lists the new errors with a "hint" '
  + 'and "fixes" (range + newText for apply_edit) where the fix is known. Errors the project already had do not block. '
  + 'Use validate_content to check content without saving.';

/** Appended to the descriptions of update_file, apply_edit and create_file. */
const STRUCTURAL_HINT = ' For structural changes prefer the structural tools, which change only the lines needed and take part '
  + 'numbers from Payanda themselves: add_part (a part usage, optionally with a new part def), move_part, allocate_function, mark_payanda_item, '
  + 'remove_part, rename_element, set_level, add_verification_case.';

/** Appended to the structural tools' descriptions. */
const STRUCTURAL_NOTE = ' Elements are found by name; a qualified name (Pkg::Name) picks one when a name is used twice. '
  + 'The tool never guesses: a missing or ambiguous name is refused with the candidates. Only your own personal projects. '
  + 'The change goes through the same check as update_file (Systemodel parser, SysML Pilot, Payanda rules in a linked project): '
  + 'a change that would add an error is refused and nothing is saved. A change to several files is saved as one commit; '
  + 'the response gives its commitId.';

const disciplineSchema = z.enum(['mechanical', 'electronic', 'software', 'none'])
  .describe('mechanical → :> MekanikParca, electronic → :> ElektronikKart (a board), software → :> YazilimBileseni, none: '
    + 'no discipline (components on a board, the top-level product, mixed assemblies)');

/**
 * Register all MCP tools on the given server.
 * `userId` is captured via closure so every tool operates in the user's scope.
 */
export function registerTools(server: McpServer, userId: string, userRole?: string): void {

  // ─── list_projects ──────────────────────────────────────────────────────────
  server.tool(
    'list_projects',
    'List the SysML projects of the authenticated user: their own projects and the projects others shared with them '
      + '(those carry "sharedBy" and "shareRole"; VIEWER is read-only, and MCP writes only to your own projects). '
      + '"payandaLinked": true marks a project Payanda plm reads; mark its parts with @PayandaItem '
      + '(resource sysml://reference/payanda, or the tool get_reference if your client cannot read resources)',
    {},
    async () => {
      const shared = await sharedProjectsFor(userId);
      const projects = await prisma.project.findMany({
        where: {
          OR: [
            { ownerId: userId },
            ...(shared.size ? [{ id: { in: [...shared.keys()] }, projectType: 'USER' as const }] : []),
          ],
        },
        orderBy: { updatedAt: 'desc' },
        include: {
          _count: { select: { files: true } },
          files: { select: { updatedAt: true }, orderBy: { updatedAt: 'desc' }, take: 1 },
        },
      });
      return mcpText(JSON.stringify(projects.map((p: { id: string; name: string; description: string | null; ownerId: string; payandaLinked: boolean; _count: { files: number }; updatedAt: Date; files?: { updatedAt: Date }[] }) => {
        const info = p.ownerId === userId ? undefined : shared.get(p.id);
        return {
          id: p.id, name: p.name, description: p.description,
          // the id of the same project in the SysML v2 API, which Payanda and System2Product use
          sysmlProjectId: projectUuid(p.id),
          fileCount: p._count.files,
          // a file save does not touch the project row, so report whichever changed last
          updatedAt: new Date(Math.max(p.updatedAt.getTime(), p.files?.[0]?.updatedAt.getTime() ?? 0)).toISOString(),
          ...(p.payandaLinked ? { payandaLinked: true } : {}),
          ...(info ? { sharedBy: info.sharedBy.email, shareRole: info.role } : {}),
        };
      }), null, 2));
    },
  );

  // ─── get_reference ──────────────────────────────────────────────────────────
  // Some clients (Gemini web) cannot read MCP resources; the same texts are served as a tool.
  server.tool(
    'get_reference',
    'Read a reference text, the same as the resource of that name: "payanda" = Modeling for Payanda (sysml://reference/payanda: '
      + '@PayandaItem, part numbers, disciplines, architecture levels, decomposition, structural tools), "syntax" = SysML v2 '
      + 'syntax quick reference (sysml://reference/syntax). Read "payanda" before writing to a project that is payandaLinked.',
    { topic: z.enum(['payanda', 'syntax']).describe('Which reference text') },
    async ({ topic }) => mcpText(topic === 'payanda' ? extensionGuide() : SYSML_REFERENCE),
  );

  // ─── list_files ─────────────────────────────────────────────────────────────
  server.tool(
    'list_files',
    'List all SysML files in a project',
    { projectId: z.string().describe(PROJECT_ID) },
    async ({ projectId }) => {

      projectId = await resolveProjectRef(projectId, userId);
      const access = await assertProjectAccess(projectId, userId, userRole);
      if (!access.allowed) return mcpText(refusalText('Project not found or access denied'), true);
      const files = await fileOps.listFiles(projectId);
      return mcpText(JSON.stringify(files.map((f: { id: string; name: string; size: number; updatedAt: Date }) => ({
        id: f.id, name: f.name, size: f.size, updatedAt: f.updatedAt.toISOString(),
      })), null, 2));
    },
  );

  // ─── read_file ──────────────────────────────────────────────────────────────
  server.tool(
    'read_file',
    'Read the content of a SysML file with line numbers, and its version (update_file takes it as baseVersion)',
    { fileId: z.string().describe('The file ID') },
    async ({ fileId }) => {
      try {
        const file = await fileOps.readFileWithAccessCheck(fileId, userId, userRole);
        const lines = file.content.split('\n');
        const numbered = lines
          .map((line: string, i: number) => `${String(i + 1).padStart(4, ' ')} | ${line}`)
          .join('\n');
        return mcpText(`File: ${file.name} (${lines.length} lines)\nVersion: ${contentVersion(file.content)}\n\n${numbered}`);
      } catch {
        return mcpText('Error: File not found or access denied', true);
      }
    },
  );

  // ─── update_file ────────────────────────────────────────────────────────────
  server.tool(
    'update_file',
    'Replace the entire content of a SysML file. The response includes the SysML v2 API commitId of this write '
      + '(GET /api/sysml/v2/projects/{projectId}/commits/{commitId}). Pass the version read_file gave as baseVersion, so that '
      + 'a change someone saved meanwhile is not overwritten.' + WRITE_GATE_NOTE + EXTENSION_WRITE_HINT + STRUCTURAL_HINT,
    {
      fileId: z.string().describe('The file ID'),
      content: z.string().describe('New SysML content (replaces entire file)'),
      baseVersion: fileVersion.optional().describe('The version from read_file that the new content is based on; '
        + 'the write is refused when the file has changed since. Without it the file is replaced whatever it is'),
    },
    async ({ fileId, content, baseVersion }) => {
      try {
        const file = await fileOps.readFileWithAccessCheck(fileId, userId, userRole);
        await fileOps.assertOwnedPersonalFile(fileId, userId);
        fileOps.assertContentSize(content);
        // Before the check, which takes seconds; the write below compares once more.
        const current = contentVersion(file.content);
        if (baseVersion !== undefined && baseVersion !== current && file.content !== content) throw FileChanged(current);
        const gate = await checkWrite(file.projectId, { fileId: file.id, fileName: file.name, content });
        if (!gate.ok) return mcpText(gateRefusal(gate), true);
        const updated = await fileOps.updateFileContent(fileId, content, userId, 'mcp', baseVersion);
        return mcpText(`File "${updated.name}" updated (${updated.size} bytes), version ${contentVersion(updated.content)}. ${gateNote(gate)}`
          + await diagnosticsBlock(updated.id, updated.name, updated.projectId)
          + await commitBlock(updated.commitId));
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );

  // ─── apply_edit ─────────────────────────────────────────────────────────────
  server.tool(
    'apply_edit',
    'Apply a precise text edit to a SysML file using 1-based line/column positions.' + WRITE_GATE_NOTE + EXTENSION_WRITE_HINT + STRUCTURAL_HINT,
    {
      fileId: z.string().describe('The file ID'),
      startLine: z.number().int().positive().describe('1-based start line'),
      startColumn: z.number().int().positive().describe('1-based start column'),
      endLine: z.number().int().positive().describe('1-based end line (inclusive)'),
      endColumn: z.number().int().positive().describe('1-based end column (exclusive)'),
      newText: z.string().describe('Replacement text (empty string to delete)'),
    },
    async ({ fileId, startLine, startColumn, endLine, endColumn, newText }) => {
      let gate: Awaited<ReturnType<typeof checkWrite>>;
      let current: string;
      try {
        const file = await fileOps.readFileWithAccessCheck(fileId, userId, userRole);
        await fileOps.assertOwnedPersonalFile(fileId, userId);
        current = file.content;
        const edited = fileOps.computeEdit(current, startLine, startColumn, endLine, endColumn, newText);
        if ('error' in edited) return mcpText(refusalText(edited.error), true);
        fileOps.assertContentSize(edited.content);
        gate = await checkWrite(file.projectId, { fileId: file.id, fileName: file.name, content: edited.content });
      } catch (err) {
        const msg = errorMessage(err);
        return mcpText(refusalText(msg.includes('not found') ? 'File not found or access denied' : msg), true);
      }
      if (!gate.ok) return mcpText(gateRefusal(gate, 'edit'), true);
      const { error, commitId } = await fileOps.applyEdit(
        fileId, startLine, startColumn, endLine, endColumn, newText, userId, 'mcp', userRole, { expectedContent: current },
      );
      if (error) return mcpText(refusalText(error.replace(/^Error: /, '')), true);

      // Show a few lines around the edit for context
      try {
        const file = await fileOps.readFileWithAccessCheck(fileId, userId, userRole);
        const resultLines = file.content.split('\n');
        const previewStart = Math.max(0, startLine - 3);
        const previewEnd = Math.min(resultLines.length, startLine + newText.split('\n').length + 2);
        const preview = resultLines.slice(previewStart, previewEnd)
          .map((l: string, i: number) => `${String(previewStart + i + 1).padStart(4, ' ')} | ${l}`)
          .join('\n');
        return mcpText(`Edit applied successfully. ${gateNote(gate)} Preview around edit:\n\n${preview}`
          + await diagnosticsBlock(file.id, file.name, file.projectId)
          + await commitBlock(commitId));
      } catch {
        return mcpText(`Edit applied successfully. ${gateNote(gate)}` + await commitBlock(commitId));
      }
    },
  );

  // ─── search_files ───────────────────────────────────────────────────────────
  server.tool(
    'search_files',
    'Search for text across all SysML files in a project',
    {
      projectId: z.string().describe(PROJECT_ID),
      query: z.string().min(1).max(500).describe('Text to search for (case-insensitive)'),
    },
    async ({ projectId, query }) => {

      projectId = await resolveProjectRef(projectId, userId);
      const access = await assertProjectAccess(projectId, userId, userRole);
      if (!access.allowed) return mcpText(refusalText('Project not found or access denied'), true);

      const matches = await fileOps.searchFiles(projectId, query);
      if (!matches.length) return mcpText(`No matches found for "${query}"`);

      return mcpText(
        `Found ${matches.length} match(es):\n\n` +
        matches.map(r => `${r.fileName}:${r.line} — ${r.text}`).join('\n'),
      );
    },
  );

  // ─── get_diagnostics ────────────────────────────────────────────────────────
  server.tool(
    'get_diagnostics',
    'Get the diagnostics (errors, warnings, infos) for a SysML file from two engines: the parser of the Systemodel '
      + 'editor (source "Systemodel") and the OMG SysML v2 Pilot Implementation, the reference implementation '
      + '(source "SysML Pilot"; stricter, e.g. imports need explicit visibility). "summary" counts both; "pilot" '
      + 'gives the counts of the pilot, or status "unavailable" with a reason (then only Systemodel diagnostics are listed). '
      + 'All files of the project are resolved together, so imports of packages declared in sibling files work. '
      + 'Positions are 1-based (same as apply_edit). At most 200 diagnostics; "truncated" is true beyond that. '
      + 'In a project linked to Payanda (or using @PayandaItem), warnings with source "Payanda" flag part numbers Payanda '
      + 'cannot read: a plain partNumber attribute, @PayandaItem without partNumber, a malformed or duplicate part number.',
    { fileId: z.string().describe('The file ID') },
    async ({ fileId }) => {
      try {
        return mcpJson(await diagnosticsOps.getFileDiagnostics(fileId, userId, userRole));
      } catch (err) {
        const msg = errorMessage(err);
        return mcpText(refusalText(msg.includes('not found') ? 'File not found or access denied' : msg), true);
      }
    },
  );

  // ─── sysml_api_get ──────────────────────────────────────────────────────────
  server.tool(
    'sysml_api_get',
    'Read the SysML v2 API (OMG Systems Modeling API 1.0, read-only) with the same access rules as '
      + 'GET https://systemodel.com/api/sysml/v2/... Paths: /projects, /projects/{projectId}, '
      + '/projects/{projectId}/branches[/{branchId}], /projects/{projectId}/commits[/{commitId}], '
      + '/projects/{projectId}/commits/{commitId}/elements[/{elementId}], '
      + '/projects/{projectId}/commits/{commitId}/roots, '
      + '/projects/{projectId}/commits/{commitId}/elements/{elementId}/relationships?direction=in|out|both. '
      + `Lists are paged: page[size] (default ${MCP_SYSML_API_DEFAULT_PAGE_SIZE} here, max 1000), page[after], page[before]; `
      + 'follow "links.next" for the next page. Responses over 1 MB are refused (use a smaller page[size]). Commits carry x-systemodel-parse (status ok|partial|failed|pending).',
    {
      path: z.string().min(1).max(2000).describe('API path, e.g. /projects/{projectId}/commits (a query string is allowed too)'),
      query: z.record(z.string().max(500)).optional()
        .describe('Optional query parameters, e.g. {"page[size]": "10", "direction": "out"}; they override the path query'),
    },
    async ({ path, query }) => {
      try {
        const out = await sysmlApi.getByUrl(path, userId, userRole, {
          defaultPageSize: MCP_SYSML_API_DEFAULT_PAGE_SIZE, maxChars: MCP_SYSML_API_MAX_CHARS, query,
        });
        return { ...mcpJson(out), ...(out.status >= 400 ? { isError: true } : {}) };
      } catch (err) {
        console.error('[mcp] sysml_api_get failed:', errorMessage(err));
        return mcpText('Error: Internal error', true);
      }
    },
  );

  // ─── validate_content ───────────────────────────────────────────────────────
  server.tool(
    'validate_content',
    'Check SysML content without saving: the content replaces the file with this name in the project '
      + '(or is treated as a new file) and is resolved together with the project\'s other files. Nothing is written. '
      + 'Returns the same shape as get_diagnostics (Systemodel + SysML Pilot diagnostics), plus "otherFiles": sibling files that get NEW errors/warnings '
      + 'because of this substitution, compared with the saved project (cross-file breakage); each entry lists only '
      + 'the introduced diagnostics and a "preexisting" count. Optional "overrides" substitute more files in memory.',
    {
      projectId: z.string().describe(PROJECT_ID),
      fileName: z.string().min(1).max(255).describe('File name, e.g. "Model.sysml"'),
      content: z.string().describe('SysML content to check'),
      overrides: z.array(z.object({
        fileName: z.string().min(1).max(255),
        content: z.string(),
      })).max(20).optional().describe('Optional: other project files to substitute in memory for this check'),
    },
    async ({ projectId, fileName, content, overrides }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        return mcpJson(await diagnosticsOps.validateContent({ projectId, fileName, content, overrides }, userId, userRole));
      } catch (err) {
        const msg = errorMessage(err);
        return mcpText(msg.includes('not found') ? 'Error: Project not found or access denied' : `Error: ${msg}`, true);
      }
    },
  );

  // ─── create_project ─────────────────────────────────────────────────────────
  server.tool(
    'create_project',
    'Create a new top-level personal SysML project owned by you',
    {
      name: z.string().trim().min(1).max(200).describe('Project name'),
      description: z.string().max(1000).optional().describe('Optional description'),
    },
    async ({ name, description }) => {
      try {
        const project = await createUserProject(userId, name, description);
        return mcpJson({ id: project.id, displayId: project.displayId, name: project.name });
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );

  // ─── create_file ────────────────────────────────────────────────────────────
  server.tool(
    'create_file',
    'Create a new SysML file in one of your own personal projects. The name must end with ".sysml"; '
      + 'creating a file whose name already exists in the project is an error (nothing is overwritten). '
      + 'Returns the new file plus a diagnostics summary.' + WRITE_GATE_NOTE + EXTENSION_WRITE_HINT + STRUCTURAL_HINT,
    {
      projectId: z.string().describe(`${PROJECT_ID}; must be your own personal project`),
      name: z.string().min(1).max(255).regex(/\.sysml$/i, 'File name must end with .sysml').describe('File name ending in .sysml'),
      content: z.string().describe('SysML content'),
    },
    async ({ projectId, name, content }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        await fileOps.assertOwnedPersonalProject(projectId, userId);
        fileOps.assertContentSize(content);
        const gate = await checkWrite(projectId, { fileId: null, fileName: fileOps.sanitizeFileName(name), content });
        if (!gate.ok) return mcpText(gateRefusal(gate), true);
        const file = await fileOps.createFile(projectId, name, content, userId, 'mcp');
        const block = await diagnosticsOps.writeDiagnosticsSummary(file.id, file.name, file.projectId);
        return mcpJson({
          id: file.id, displayId: file.displayId, name: file.name, size: file.size, check: gateNote(gate), ...block,
          ...(file.commitId ? { commitId: file.commitId, parseStatus: await commitParseStatus(file.commitId) } : {}),
        });
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );
  /** Runs a structural plan (gate + save) and formats the response. */
  const runStructural = async (projectId: string, plan: structural.Plan, note: string) => {
    const out = await structural.runPlan(projectId, userId, plan, note);
    const reserved = plan.partNumber
      ? `\n\nPart number ${plan.partNumber} is reserved in your name; pass it again as partNumber if you retry.`
      : '';
    if (!out.saved) return mcpText(`${plan.summary.join(' ')}\n\n${gateRefusal(out.gate)}${reserved}`, true);
    const primary = out.files.find(f => f.id === plan.primaryFileId) ?? out.files[0];
    const resolution = plan.model.resolved || plan.namesResolved ? '' : ` ${structural.TEXT_LEVEL_NOTE}`;
    return mcpText(`Saved. ${plan.summary.join(' ')} ${gateNote(out.gate)}${resolution}`
      + `\nFiles changed: ${out.files.map(f => f.name).join(', ')}.`
      + await diagnosticsBlock(primary.id, primary.name, projectId)
      + await commitBlock(out.commitId));
  };

  // ─── add_part ───────────────────────────────────────────────────────────────
  server.tool(
    'add_part',
    'Add a part usage to a part def: writes `part <usage>[<multiplicity>] : <Type>;` in <parent> (after its other part usages). '
      + 'Give type for an existing part def, or newType to create the part def too, right after the parent: '
      + 'with the discipline as specialization and, unless payandaItem is false, @PayandaItem with a part number that this tool '
      + 'reserves in Payanda in your name (revision "A", draft); `private import PayandaCore::*;` is added when the package lacks it. '
      + 'Use it for every new part instead of calling next_part_number and editing text.' + STRUCTURAL_NOTE,
    {
      projectId: z.string().describe(PROJECT_ID),
      parent: z.string().min(1).max(500).describe('Part def that gets the usage, e.g. "ControlUnit" or "QueueCallerSystem::ControlUnit"'),
      usage: z.string().min(1).max(200).describe('Name of the new part usage, e.g. "display"'),
      multiplicity: z.union([z.string().max(20), z.number().int().positive()]).optional().describe('Optional, e.g. 4 or "0..*"'),
      type: z.string().min(1).max(500).optional().describe('Existing part def to type the usage with'),
      newType: z.object({
        name: z.string().min(1).max(200).describe('Name of the new part def, e.g. "DisplayModule"'),
        discipline: disciplineSchema.optional(),
        payandaItem: z.boolean().optional().describe('Mark it with @PayandaItem (default true)'),
        partNumber: z.string().max(40).optional().describe('Only when retrying with a number Payanda already gave you'),
      }).optional().describe('Create this part def and type the usage with it'),
    },
    async ({ projectId, parent, usage, multiplicity, type, newType }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        await fileOps.assertOwnedPersonalProject(projectId, userId);
        const plan = await structural.planAddPart(projectId, userId, { parent, usage, multiplicity, type, newType });
        return await runStructural(projectId, plan, `add_part ${usage} to ${parent}`);
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );

  // ─── move_part ──────────────────────────────────────────────────────────────
  server.tool(
    'move_part',
    'Move a part usage (its whole statement, body included) from one part def to another, also across files. '
      + 'The part keeps its part number; only its place in the product tree changes. Its type is rewritten as a qualified '
      + 'name when the new place needs it. Refused when other statements of the old parent refer to the usage '
      + '(allocate, connect …): move or rewrite those first.' + STRUCTURAL_NOTE,
    {
      projectId: z.string().describe(PROJECT_ID),
      from: z.string().min(1).max(500).describe('Part def that holds the usage now'),
      usage: z.string().min(1).max(200).describe('Name of the part usage to move'),
      to: z.string().min(1).max(500).describe('Part def that gets it'),
    },
    async ({ projectId, from, usage, to }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        await fileOps.assertOwnedPersonalProject(projectId, userId);
        const plan = await structural.planMovePart(projectId, { from, usage, to });
        return await runStructural(projectId, plan, `move_part ${usage} from ${from} to ${to}`);
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );

  // ─── remove_part ────────────────────────────────────────────────────────────
  server.tool(
    'remove_part',
    'Remove a part from the model: either a part usage from its parent (parent + usage) or a part def (partDef). Refused, with '
      + 'the list of what is bound to it, while anything else refers to it or it holds links itself (part usages, allocations, '
      + 'satisfy and verification links, connections, design, production, change or evidence records): nothing is cut silently. '
      + 'A Payanda part is removed only as a draft of its first revision; one that is released, in review or whose state cannot '
      + 'be read is refused (it leaves the product through an MDE in Payanda plm). The same holds for the parent and the type of '
      + 'a part usage. Ask the user before removing a part they did not name. Needs the SysML Pilot and a model without errors.' + STRUCTURAL_NOTE,
    {
      projectId: z.string().describe(PROJECT_ID),
      partDef: z.string().min(1).max(500).optional().describe('The part def to remove (not with parent/usage)'),
      parent: z.string().min(1).max(500).optional().describe('Part def that holds the part usage to remove'),
      usage: z.string().min(1).max(200).optional().describe('Name of the part usage to remove from the parent'),
    },
    async ({ projectId, partDef, parent, usage }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        await fileOps.assertOwnedPersonalProject(projectId, userId);
        const plan = await changes.planRemovePart(projectId, { partDef, parent, usage });
        return await runStructural(projectId, plan, partDef ? `remove_part ${partDef}` : `remove_part ${usage} from ${parent}`);
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );

  // ─── rename_element ─────────────────────────────────────────────────────────
  server.tool(
    'rename_element',
    'Rename any named element (part def, usage, attribute, port, requirement, action, package …): its declaration and every '
      + 'reference to it in all files of the project, as the SysML Pilot resolves them. Comments, docs and texts with the same '
      + 'word are not changed, nor are short names (<\'ID\'>) and part numbers. Refused when the new name is taken or would '
      + 'make any reference lead to another element. Needs the SysML Pilot and a model without errors.' + STRUCTURAL_NOTE,
    {
      projectId: z.string().describe(PROJECT_ID),
      element: z.string().min(1).max(500).describe('The element now, e.g. "Cover", "Cover::mass" or "Lib::Cover"'),
      newName: z.string().min(1).max(200).describe('New name: letters, digits and _, not starting with a digit'),
    },
    async ({ projectId, element, newName }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        await fileOps.assertOwnedPersonalProject(projectId, userId);
        const plan = await changes.planRenameElement(projectId, { element, newName });
        return await runStructural(projectId, plan, `rename_element ${element} to ${newName}`);
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );

  // ─── set_level ──────────────────────────────────────────────────────────────
  server.tool(
    'set_level',
    'Set the decomposition level of a part def: writes `@Kademe { tur = KademeTuru::<level>; }` or changes the level it has. '
      + 'A level that is already set is reported and nothing is written.' + STRUCTURAL_NOTE,
    {
      projectId: z.string().describe(PROJECT_ID),
      partDef: z.string().min(1).max(500).describe('The part def'),
      level: z.enum(LEVELS).describe('sistemlerSistemi (system of systems), sistem (system), altSistem (subsystem), bilesen (component)'),
    },
    async ({ projectId, partDef, level }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        await fileOps.assertOwnedPersonalProject(projectId, userId);
        const plan = await changes.planSetLevel(projectId, { partDef, level });
        if ('already' in plan) return mcpText(plan.already);
        return await runStructural(projectId, plan, `set_level ${partDef} ${level}`);
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );

  // ─── add_verification_case ──────────────────────────────────────────────────
  server.tool(
    'add_verification_case',
    'Add a verification case for a part def: a `verification def <\'ID\'> Name` with the part as its subject, the requirements '
      + 'it verifies and optional simple criteria, and its usage, next to the part def. The part def and the requirements must '
      + 'exist. It writes no result and no evidence: those come from the test. Needs the SysML Pilot and a model without errors.' + STRUCTURAL_NOTE,
    {
      projectId: z.string().describe(PROJECT_ID),
      id: z.string().min(1).max(100).describe('Short name of the case, unique in the project, e.g. "PAN-VC-011"'),
      name: z.string().min(1).max(200).describe('Name of the verification def, starting with a capital letter, e.g. "KutleDogrulama"'),
      partDef: z.string().min(1).max(500).describe('The part def under test'),
      requirements: z.array(z.string().min(1).max(500)).min(1).describe('Requirement usages it verifies, by name or short name'),
      doc: z.string().max(5000).optional().describe('What is tested and how'),
      criteria: z.array(z.object({
        feature: z.string().describe('Attribute of the part def, e.g. "mass"'),
        op: z.string().describe('<=, >=, <, > or =='),
        value: z.string().describe('Number, with a unit where it has one, e.g. "0.9 [s]"'),
      })).optional().describe('Pass criteria from the requirements; never invent a value'),
    },
    async ({ projectId, id, name, partDef, requirements, doc, criteria }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        await fileOps.assertOwnedPersonalProject(projectId, userId);
        const plan = await changes.planAddVerificationCase(projectId, { id, name, partDef, requirements, doc, criteria });
        return await runStructural(projectId, plan, `add_verification_case ${id} for ${partDef}`);
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );

  // ─── allocate_function ──────────────────────────────────────────────────────
  server.tool(
    'allocate_function',
    'Allocate a function (an action def) to a part: in the context part def writes `perform action <usage> : <Function>;` '
      + '(reused when the context already performs that function) and `allocate <usage> to <path>;`. The path goes from '
      + 'the context through part usages, e.g. controlUnit.electronics.mcu; each step is checked, and a wrong step is refused '
      + 'with the usages that exist. An allocation that already exists is reported and nothing is written.' + STRUCTURAL_NOTE,
    {
      projectId: z.string().describe(PROJECT_ID),
      context: z.string().min(1).max(500).describe('Part def that holds the allocation, usually the product or a subsystem'),
      function: z.string().min(1).max(500).describe('The action def to allocate, e.g. "DisplayRenderFunction"'),
      to: z.string().min(1).max(500).describe('Path of part usages from the context, e.g. "controlUnit.electronics.displayDriver"'),
      usage: z.string().min(1).max(200).optional().describe('Name of the perform usage (default: the function name in lowerCamelCase)'),
    },
    async ({ projectId, context, function: fn, to, usage }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        await fileOps.assertOwnedPersonalProject(projectId, userId);
        const plan = await structural.planAllocateFunction(projectId, { context, function: fn, to, usage });
        if ('already' in plan) return mcpText(plan.already);
        return await runStructural(projectId, plan, `allocate_function ${fn} to ${to}`);
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );

  // ─── mark_payanda_item ──────────────────────────────────────────────────────
  server.tool(
    'mark_payanda_item',
    'Make an existing part def a Payanda part: adds `@PayandaItem { partNumber = …; revision = "A"; lifecycle = '
      + 'LifecycleState::draft; }` with a part number this tool reserves in Payanda in your name, the discipline as '
      + 'specialization when given, and `private import PayandaCore::*;` when the package lacks it. Refused for a part def '
      + 'that is already marked (a part keeps its number).' + STRUCTURAL_NOTE,
    {
      projectId: z.string().describe(PROJECT_ID),
      partDef: z.string().min(1).max(500).describe('The part def to mark'),
      discipline: disciplineSchema.optional(),
      partNumber: z.string().max(40).optional().describe('Only when retrying with a number Payanda already gave you'),
    },
    async ({ projectId, partDef, discipline, partNumber }) => {

      projectId = await resolveProjectRef(projectId, userId);
      try {
        await fileOps.assertOwnedPersonalProject(projectId, userId);
        const plan = await structural.planMarkPayandaItem(projectId, userId, { partDef, discipline, partNumber });
        return await runStructural(projectId, plan, `mark_payanda_item ${partDef}`);
      } catch (err) {
        return mcpText(refusalText(errorMessage(err)), true);
      }
    },
  );
}
