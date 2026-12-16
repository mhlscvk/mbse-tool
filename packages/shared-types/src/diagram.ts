// SysML v2 Standard View Types (Section 9.2.20)
export type ViewType = 'general' | 'interconnection' | 'action-flow' | 'state-transition'
  | 'sequence' | 'grid' | 'browser' | 'geometry';

// Sprotty-compatible diagram model types
export interface SModelRoot {
  type: 'graph';
  id: string;
  children: (SNode | SEdge)[];
}

export interface SNode {
  type: 'node';
  id: string;
  position: { x: number; y: number };
  size: { width: number; height: number };
  children: SLabel[];
  cssClasses?: string[];
  data?: Record<string, unknown>;
}

export interface SEdge {
  type: 'edge';
  id: string;
  sourceId: string;
  targetId: string;
  children: SLabel[];
  routingPoints?: { x: number; y: number }[];
  cssClasses?: string[];
  data?: Record<string, unknown>;
}

export interface SLabel {
  type: 'label';
  id: string;
  text: string;
  position?: { x: number; y: number };
  data?: Record<string, unknown>;
}

export interface DiagnosticFix {
  title: string;
  newText: string;
}

export interface DiagramDiagnostic {
  severity: 'error' | 'warning' | 'info';
  message: string;
  line: number;       // 1-based
  column: number;     // 1-based
  endLine?: number;
  endColumn?: number;
  fixes?: DiagnosticFix[];
}

// Phase 0 renderer-refactor: which pipeline produced the SModelRoot.
// Carried inside DiagramMessage._meta so the renderer wedge is observable
// from the frontend (and from WebSocket frames in DevTools) without changing
// the transport.
export type RendererOutcome =
  | 'new'
  | 'old-default'
  | 'old-fallback-from-new'
  | 'old-fallback-not-registered';

export type DiagramMessage =
  | {
      kind: 'model';
      model: SModelRoot;
      diagnostics: DiagramDiagnostic[];
      viewType?: ViewType;
      _meta?: { rendererUsed: RendererOutcome };
    }
  | { kind: 'error'; message: string }
  | { kind: 'clear' };

// ── HTTPS fallback for the diagram channel ──────────────────────────────────
// Some networks (corporate proxies) block WebSocket upgrades. The web client
// then sends the same parse request as one HTTPS POST to
// `/api/diagram/render`. Sibling files are cached server-side under a
// client-chosen `contextId`, so they travel only once per context change.

export interface DiagramHttpRequest {
  kind: 'parse';
  uri: string;
  content: string;
  viewType?: ViewType;
  showInherited?: boolean;
  /** Identifies the sibling-file context; omit for none. */
  contextId?: string;
  /** Sibling files; sent with the first request for a `contextId`, or after `context-missing`. */
  files?: { name: string; content: string }[];
}

/** A diagram message, or a request to resend the sibling files for `contextId`. */
export type DiagramHttpResponse = DiagramMessage | { kind: 'context-missing' };
