import type { SysMLModel, DiagramMessage, SModelRoot, DiagramDiagnostic, ViewType, DiagramHttpRequest, DiagramHttpResponse } from '@systemodel/shared-types';

function getDiagramUrl(): string {
  if (import.meta.env.VITE_DIAGRAM_URL) return import.meta.env.VITE_DIAGRAM_URL;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/diagram`;
}

/**
 * HTTPS fallback endpoint. Some networks (corporate proxies, firewalls) block
 * WebSocket upgrades; after `WS_FAILURES_BEFORE_HTTP` attempts in a row that
 * never open, the client sends each parse as a plain HTTPS POST instead.
 */
export const DIAGRAM_HTTP_URL = '/api/diagram/render';

/** WebSocket attempts that never open before switching to HTTPS. */
export const WS_FAILURES_BEFORE_HTTP = 2;
/** A WebSocket that hasn't opened by then is hung (some proxies hang the upgrade): use HTTPS at once. */
export const WS_OPEN_TIMEOUT_MS = 2000;
/** Remembers for this tab that the network needs HTTPS, so a reload doesn't wait again. */
export const TRANSPORT_KEY = 'systemodel.diagram-transport';
/** In HTTPS mode, wait this long after the last edit before sending. */
export const HTTP_DEBOUNCE_MS = 250;
export const HTTP_RETRY_MIN_MS = 2000;
const HTTP_RETRY_MAX_MS = 30000;

type DiagramListener = (model: SModelRoot, diagnostics: DiagramDiagnostic[]) => void;
type ErrorListener = (message: string) => void;
type ClearListener = () => void;
type PendingText = { uri: string; content: string; viewType?: ViewType; showInherited?: boolean };
type ContextFiles = { name: string; content: string }[];

export type DiagramTransport = 'websocket' | 'http';

function newContextId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export class DiagramClient {
  private ws: WebSocket | null = null;
  private listeners: DiagramListener[] = [];
  private errorListeners: ErrorListener[] = [];
  private clearListeners: ClearListener[] = [];
  private reconnectDelay = 2000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;
  private pendingText: PendingText | null = null;
  /** Sibling files of the open file; re-sent on every (re)connect. */
  private context: ContextFiles | null = null;

  // ── Transport selection ──
  private transport: DiagramTransport = 'websocket';
  /** WebSocket attempts in a row that closed without ever opening. */
  private wsFailures = 0;

  // ── HTTPS mode ──
  /** Names the current `context` on the server; changes with every setContext. */
  private contextId: string | null = null;
  /** Whether the server has the files for `contextId` (send them until it does). */
  private contextSent = false;
  private httpTimer: ReturnType<typeof setTimeout> | null = null;
  private httpInFlight = false;
  private httpRetryDelay = HTTP_RETRY_MIN_MS;
  private active = false;

  constructor(
    private readonly wsUrl: string = getDiagramUrl(),
    private readonly httpUrl: string = DIAGRAM_HTTP_URL,
    private readonly fetchFn: (input: string, init: RequestInit) => Promise<Response> = (input, init) => fetch(input, init),
  ) {
    try {
      if (sessionStorage.getItem(TRANSPORT_KEY) === 'http') this.transport = 'http';
    } catch { /* storage blocked: decide again */ }
  }

  /** The transport in use: WebSocket, or the HTTPS fallback after the WebSocket kept failing. */
  getTransport(): DiagramTransport {
    return this.transport;
  }

  connect(): void {
    this.active = true;
    this.intentionalClose = false;
    if (this.transport === 'http') {
      // Already fell back during this page's lifetime: don't wait for the WebSocket again.
      if (this.pendingText) this.scheduleHttp(0);
      return;
    }

    // Clean up any pending reconnect, and close an existing connection cleanly
    this.clearReconnect();
    this.clearOpenTimer();
    this.dropSocket();

    let opened = false;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.wsUrl);
    } catch {
      this.onSocketFailed();
      return;
    }
    this.ws = ws;

    this.openTimer = setTimeout(() => {
      this.openTimer = null;
      if (opened || this.ws !== ws) return;
      console.warn(`[Diagram] WebSocket did not open within ${WS_OPEN_TIMEOUT_MS}ms`);
      this.dropSocket();
      if (!this.intentionalClose) this.useHttp();
    }, WS_OPEN_TIMEOUT_MS);

    ws.onopen = () => {
      opened = true;
      this.clearOpenTimer();
      console.log('[Diagram] Connected to diagram service');
      this.reconnectDelay = 2000;
      this.wsFailures = 0;
      if (this.context) ws.send(JSON.stringify({ kind: 'context', files: this.context }));
      if (this.pendingText) {
        const p = this.pendingText;
        this.pendingText = null;
        this.sendText(p.uri, p.content, p.viewType, p.showInherited);
      }
    };

    ws.onmessage = (event) => {
      let msg: DiagramMessage;
      try {
        msg = JSON.parse(event.data as string) as DiagramMessage;
      } catch {
        console.error('[Diagram] Failed to parse message');
        return;
      }
      this.dispatch(msg);
    };

    ws.onclose = () => {
      this.clearOpenTimer();
      if (this.intentionalClose || this.ws !== ws) return;
      this.ws = null;
      if (opened) this.scheduleReconnect();
      else this.onSocketFailed();
    };

    ws.onerror = () => {
      // onclose will fire after this — let it handle reconnect
    };
  }

  /** Send SysML text content to be parsed server-side */
  sendText(uri: string, content: string, viewType?: ViewType, showInherited?: boolean): void {
    if (this.transport === 'http') {
      this.pendingText = { uri, content, viewType, showInherited };
      this.scheduleHttp(HTTP_DEBOUNCE_MS);
      return;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.pendingText = { uri, content, viewType, showInherited };
      return;
    }
    this.ws.send(JSON.stringify({ kind: 'parse', uri, content, viewType, showInherited }));
  }

  /**
   * Set the open file's sibling files (null clears them). Their packages
   * resolve `import Sibling::*` in the next parses; send the text again after
   * this to refresh the diagnostics.
   */
  setContext(files: ContextFiles | null): void {
    this.context = files;
    this.contextId = files ? newContextId() : null;
    this.contextSent = false;
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ kind: 'context', files: files ?? [] }));
    }
  }

  /** Send a pre-built AST model (future: from LSP) */
  sendModel(model: SysMLModel): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ kind: 'model', model }));
    }
  }

  onModel(listener: DiagramListener): () => void {
    this.listeners.push(listener);
    return () => { this.listeners = this.listeners.filter((l) => l !== listener); };
  }

  onError(listener: ErrorListener): () => void {
    this.errorListeners.push(listener);
    return () => { this.errorListeners = this.errorListeners.filter((l) => l !== listener); };
  }

  onClear(listener: ClearListener): () => void {
    this.clearListeners.push(listener);
    return () => { this.clearListeners = this.clearListeners.filter((l) => l !== listener); };
  }

  disconnect(): void {
    this.active = false;
    this.intentionalClose = true;
    this.context = null;
    this.contextId = null;
    this.contextSent = false;
    this.pendingText = null;
    this.clearReconnect();
    this.clearOpenTimer();
    if (this.httpTimer) {
      clearTimeout(this.httpTimer);
      this.httpTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }

  // ── Internals ──

  private dispatch(msg: DiagramMessage): void {
    if (msg.kind === 'model') {
      this.listeners.forEach((l) => l(msg.model, msg.diagnostics ?? []));
    } else if (msg.kind === 'error') {
      this.errorListeners.forEach((l) => l(msg.message));
    } else if (msg.kind === 'clear') {
      this.clearListeners.forEach((l) => l());
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearOpenTimer(): void {
    if (this.openTimer) {
      clearTimeout(this.openTimer);
      this.openTimer = null;
    }
  }

  private dropSocket(): void {
    if (!this.ws) return;
    const oldWs = this.ws;
    this.ws = null;
    oldWs.onopen = null;
    oldWs.onclose = null; // Detach handlers to prevent a spurious reconnect
    oldWs.onerror = null;
    oldWs.onmessage = null;
    try { oldWs.close(); } catch { /* already closed */ }
  }

  /** A WebSocket attempt ended without ever opening. */
  private onSocketFailed(): void {
    if (this.intentionalClose) return;
    this.wsFailures++;
    if (this.wsFailures >= WS_FAILURES_BEFORE_HTTP) {
      this.useHttp();
      return;
    }
    this.scheduleReconnect();
  }

  private useHttp(): void {
    console.warn('[Diagram] WebSocket unavailable on this network — using HTTPS instead');
    this.transport = 'http';
    try { sessionStorage.setItem(TRANSPORT_KEY, 'http'); } catch { /* storage blocked */ }
    this.clearReconnect();
    if (this.pendingText) this.scheduleHttp(0);
  }

  private scheduleReconnect(): void {
    console.log(`[Diagram] Disconnected — reconnecting in ${this.reconnectDelay}ms`);
    this.clearReconnect();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30000);
      this.connect();
    }, this.reconnectDelay);
  }

  private scheduleHttp(delayMs: number): void {
    if (!this.active) return;
    if (this.httpTimer) clearTimeout(this.httpTimer);
    this.httpTimer = setTimeout(() => {
      this.httpTimer = null;
      void this.flushHttp();
    }, delayMs);
  }

  /**
   * Send the latest pending text. One request at a time: edits made while a
   * request is in flight replace `pendingText` and go out when it returns, so
   * answers can't arrive out of order.
   */
  private async flushHttp(): Promise<void> {
    if (this.httpInFlight || !this.pendingText || !this.active) return;
    const p = this.pendingText;
    this.pendingText = null;
    this.httpInFlight = true;

    const contextId = this.contextId;
    const req: DiagramHttpRequest = { kind: 'parse', uri: p.uri, content: p.content, viewType: p.viewType, showInherited: p.showInherited };
    if (contextId && this.context) {
      req.contextId = contextId;
      if (!this.contextSent) req.files = this.context;
    }

    let retryAfter: number | null = null;
    try {
      const res = await this.fetchFn(this.httpUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(req),
      });
      if (res.status === 429 || res.status >= 500) {
        retryAfter = this.nextRetryDelay();
      } else {
        const msg = await res.json() as DiagramHttpResponse;
        if (msg.kind === 'context-missing') {
          // The server lost the files (restart, eviction): send them again at once.
          if (this.contextId === contextId) this.contextSent = false;
          retryAfter = req.files ? this.nextRetryDelay() : 0;
        } else {
          if (req.files && this.contextId === contextId) this.contextSent = true;
          this.httpRetryDelay = HTTP_RETRY_MIN_MS;
          if (this.active) this.dispatch(msg);
        }
      }
    } catch {
      retryAfter = this.nextRetryDelay();
    } finally {
      this.httpInFlight = false;
    }

    if (!this.active) return;
    if (retryAfter !== null) {
      // Keep a newer edit if one arrived meanwhile; otherwise retry this one.
      if (!this.pendingText) this.pendingText = p;
      if (retryAfter > 0) console.log(`[Diagram] HTTPS request failed — retrying in ${retryAfter}ms`);
      this.scheduleHttp(retryAfter);
    } else if (this.pendingText) {
      this.scheduleHttp(0);
    }
  }

  private nextRetryDelay(): number {
    const delay = this.httpRetryDelay;
    this.httpRetryDelay = Math.min(delay * 2, HTTP_RETRY_MAX_MS);
    return delay;
  }
}

export const diagramClient = new DiagramClient();
