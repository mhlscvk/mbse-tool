/**
 * One diagram request → one diagram message. Shared by the `/diagram`
 * WebSocket and the HTTPS fallback (`POST /internal/render`, reached through
 * api-server's `/api/diagram/render`) so both transports answer identically.
 */
import type { SysMLModel, DiagramMessage, DiagramDiagnostic, ViewType, DiagramHttpResponse } from '@systemodel/shared-types';
import { parseSysMLText } from './parser/sysml-text-parser.js';
import { renderDiagramWedge } from './rendering/pipeline.js';
import { extractPackageSymbols, mergePackageSymbols, type ExternalPackages } from './diagnostics/project-diagnostics.js';

export type RenderRequest =
  | { kind: 'parse'; uri: string; content: string; viewType?: ViewType; showInherited?: boolean }   // text → parse server-side
  | { kind: 'model'; model: SysMLModel; viewType?: ViewType; showInherited?: boolean };              // pre-built AST (future: from LSP)

export const MAX_CONTEXT_FILES = 200; // same cap as MCP project diagnostics
export const CONTEXT_FILES_ERROR = 'Invalid request: files must be at most 200 { name, content } strings';

const VALID_VIEW_TYPES = new Set(['general', 'interconnection', 'action-flow', 'state-transition', 'sequence', 'grid', 'browser', 'geometry']);

export function emptyPackages(): ExternalPackages {
  return Object.create(null);
}

/** Sibling files → their merged packages, or null when the list is invalid. */
export function contextPackages(files: unknown): ExternalPackages | null {
  if (!Array.isArray(files) || files.length > MAX_CONTEXT_FILES
    || !files.every((f) => f && typeof f.name === 'string' && typeof f.content === 'string')) {
    return null;
  }
  const merged = emptyPackages();
  for (const f of files as { content: string }[]) mergePackageSymbols(merged, extractPackageSymbols(f.content));
  return merged;
}

/** Parse (or take) the model and lay it out. Never throws: errors become `{ kind: 'error' }`. */
export async function renderRequest(request: RenderRequest, siblingPackages: ExternalPackages): Promise<DiagramMessage> {
  try {
    let model: SysMLModel;
    let diagnostics: DiagramDiagnostic[] = [];
    const viewType: ViewType = (request.viewType && VALID_VIEW_TYPES.has(request.viewType))
      ? request.viewType : 'general';

    if (request.kind === 'parse') {
      if (typeof request.uri !== 'string' || typeof request.content !== 'string') {
        return { kind: 'error', message: 'Invalid request: uri and content must be strings' };
      }
      const result = parseSysMLText(request.uri, request.content, { externalPackages: siblingPackages });
      model = result.model;
      diagnostics = result.diagnostics;
    } else if (request.kind === 'model') {
      if (!request.model || !Array.isArray(request.model.nodes)) {
        return { kind: 'error', message: 'Invalid request: model must have nodes array' };
      }
      model = request.model;
    } else {
      return { kind: 'error', message: 'Unknown request kind' };
    }

    if (model.nodes.length === 0) return { kind: 'clear' };

    // Transform AST to diagram model; client handles compound layout.
    // The wedge sits between us and `transformToBDD` so that future
    // view-specific renderers can be opted into per request without
    // touching this handler.
    const showInherited = request.showInherited === true;
    const { result: sModel, rendererUsed } = await renderDiagramWedge(
      model,
      viewType,
      showInherited,
      {}, // the diagram channel isn't authenticated — context.userId stays undefined
    );
    return { kind: 'model', model: sModel, diagnostics, viewType, _meta: { rendererUsed } };
  } catch (err) {
    // Sanitize error — never leak internal details to client
    const internal = err instanceof Error ? err.message : String(err);
    console.error('[Diagram] Error processing request:', internal);
    return { kind: 'error', message: 'Failed to process request' };
  }
}

// ── HTTPS fallback ───────────────────────────────────────────────────────────

const CONTEXT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
export const CONTEXT_CACHE_MAX = 100;
export const CONTEXT_CACHE_TTL_MS = 30 * 60 * 1000;

/**
 * Sibling packages per HTTP client context. A WebSocket keeps them on the
 * connection; plain HTTPS has no connection, so the client names its context
 * and the files are sent once. Least recently used entries are evicted.
 */
export class ContextCache {
  private entries = new Map<string, { packages: ExternalPackages; at: number }>();

  constructor(private readonly max = CONTEXT_CACHE_MAX, private readonly ttlMs = CONTEXT_CACHE_TTL_MS,
    private readonly now: () => number = Date.now) {}

  get(id: string): ExternalPackages | undefined {
    const e = this.entries.get(id);
    if (!e) return undefined;
    if (this.now() - e.at > this.ttlMs) {
      this.entries.delete(id);
      return undefined;
    }
    // Refresh recency
    this.entries.delete(id);
    e.at = this.now();
    this.entries.set(id, e);
    return e.packages;
  }

  set(id: string, packages: ExternalPackages): void {
    this.entries.delete(id);
    this.entries.set(id, { packages, at: this.now() });
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

/** Handle one HTTPS fallback request body. Returns the HTTP status and JSON body. */
export async function renderHttpRequest(body: unknown, cache: ContextCache): Promise<{ status: number; body: DiagramHttpResponse }> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.kind !== 'parse') {
    return { status: 400, body: { kind: 'error', message: 'Invalid request: kind must be "parse"' } };
  }

  let packages = emptyPackages();
  if (b.contextId !== undefined) {
    if (typeof b.contextId !== 'string' || !CONTEXT_ID_RE.test(b.contextId)) {
      return { status: 400, body: { kind: 'error', message: 'Invalid request: contextId' } };
    }
    if (b.files !== undefined) {
      const merged = contextPackages(b.files);
      if (!merged) return { status: 400, body: { kind: 'error', message: CONTEXT_FILES_ERROR } };
      cache.set(b.contextId, merged);
      packages = merged;
    } else {
      const cached = cache.get(b.contextId);
      if (!cached) return { status: 200, body: { kind: 'context-missing' } };
      packages = cached;
    }
  }

  const message = await renderRequest({
    kind: 'parse',
    uri: b.uri as string,
    content: b.content as string,
    viewType: b.viewType as ViewType | undefined,
    showInherited: b.showInherited as boolean | undefined,
  }, packages);
  return { status: 200, body: message };
}
