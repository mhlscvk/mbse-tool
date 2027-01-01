import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { findNodeByName, getNodeSourceRange } from '../utils/sysml-helpers.js';
import { useParams, useNavigate } from 'react-router-dom';
import { api, type ApiError } from '../services/api-client.js';
import { followFile } from '../services/live-updates.js';
import { pollWhileVisible } from '../utils/poll.js';
import { diagramClient } from '../services/diagram-client.js';
import MonacoEditor from '../components/Editor/MonacoEditor.js';
import type { EditorMarker, EditorMarkerFix, MonacoEditorHandle } from '../components/Editor/MonacoEditor.js';
import PartNumberNotice from '../components/Editor/PartNumberNotice.js';
import DiagramViewer from '../components/Diagram/DiagramViewer.js';
import ViewPicker from '../components/Diagram/ViewPicker.js';
import ElementPanel from '../components/Diagram/ElementPanel.js';
import AiAssistant from '../components/AI/AiAssistant.js';
import Header from '../components/Layout/Header.js';
import { chooseDialog, confirmDialog } from '../components/ConfirmDialog.js';
import { useLocalStorage } from '../hooks/useLocalStorage.js';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { usePartNumberCheck } from '../hooks/usePartNumberCheck.js';
import { HeldError, useFileSaves } from '../hooks/useFileSaves.js';
import { draftStore, editorTextKey } from '../utils/editor-texts.js';
import { useAuthStore } from '../store/auth.js';
import { useTheme } from '../store/theme.js';
import { useRecentFilesStore } from '../store/recent-files.js';
import type { SysMLFile, SModelRoot, SNode, SEdge, DiagramDiagnostic, ViewType, ElementLock } from '@systemodel/shared-types';
import { computeDiffHunks, type DiffHunk } from '../utils/line-diff.js';

const MIN_PANE_PCT = 15; // minimum pane width as % of container
const SIGN_OUT_SAVE_MS = 5000; // signing out waits this long for the last save

/** Every file gets an editor of its own: text, access and late answers of one file cannot reach another. */
export default function EditorPage() {
  const { projectId, fileId } = useParams<{ projectId: string; fileId: string }>();
  return <FileEditor key={`${projectId}/${fileId}`} projectId={projectId} fileId={fileId} />;
}

function FileEditor({ projectId, fileId }: { projectId?: string; fileId?: string }) {
  const navigate = useNavigate();
  const lsPrefix = `systemodel:${projectId ?? ''}:${fileId ?? ''}`;

  const [file, setFile] = useState<SysMLFile | null>(null);
  const [content, setContent] = useState('');
  const [diagram, setDiagram] = useState<SModelRoot | null>(null);
  const [error, setError] = useState(''); // the file could not be opened
  const [attempt, setAttempt] = useState(0); // opening it again after that
  const [notice, setNotice] = useState(''); // an action was refused; the editor stays
  const [readOnly, setReadOnly] = useState(false);
  const monacoRef = useRef<MonacoEditorHandle>(null);

  // Part numbers are checked after the save, on their own: the save neither waits nor fails for them.
  const { report: partNumbers, check: checkPartNumbers } = usePartNumberCheck(projectId, fileId);
  const versionRef = useRef<string | undefined>(); // of the text on the server, as far as this page knows
  // Whose text this is: stays the same when the session ends while the file is open
  const [ownerId] = useState(() => useAuthStore.getState().user?.id);
  const [draft] = useState(() => draftStore(ownerId, fileId));
  const { status: saveStatus, loaded, reread, hold, held, edited, saveNow, flush } = useFileSaves(async (text) => {
    if (!projectId || !fileId) return;
    try {
      setVersion((await api.files.update(projectId, fileId, text, versionRef.current)).version);
    } catch (e) {
      const current = (e as Partial<ApiError>)?.currentVersion;
      if (!current) throw e;
      versionRef.current = current; // what a Save now replaces
      setNotice(tr('editor.changed_by_other'));
      throw new HeldError();
    }
    checkPartNumbers();
  }, (text) => { if (text === null) draft.clear(); else draft.write({ text, version: held() === 'changed' ? null : versionRef.current ?? null }); });
  const saving = saveStatus === 'saving';

  // ─── Content history (undo/redo, max 10 snapshots, persisted) ───────────
  const MAX_HISTORY = 10;
  const historyKey = editorTextKey('history', ownerId, fileId);
  const redoKey = editorTextKey('redo', ownerId, fileId);
  const versionKey = editorTextKey('version', ownerId, fileId);
  const historyRef = useRef<string[]>([]);
  const redoStackRef = useRef<string[]>([]);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const persistStacks = useCallback(() => {
    try {
      sessionStorage.setItem(historyKey, JSON.stringify(historyRef.current));
      sessionStorage.setItem(redoKey, JSON.stringify(redoStackRef.current));
    } catch { /* storage full — non-critical */ }
  }, [historyKey, redoKey]);

  const pushHistory = useCallback((snapshot: string) => {
    const h = historyRef.current;
    if (h.length > 0 && h[h.length - 1] === snapshot) return;
    h.push(snapshot);
    if (h.length > MAX_HISTORY) h.shift();
    redoStackRef.current = [];
    setCanUndo(h.length > 0);
    setCanRedo(false);
    persistStacks();
  }, [persistStacks]);

  /** The text on screen is this version. The undo history belongs to it. */
  const setVersion = useCallback((version: string | undefined) => {
    versionRef.current = version;
    try { sessionStorage.setItem(versionKey, version ?? ''); } catch { /* storage full: the history is dropped next time */ }
  }, [versionKey]);

  /** Undo replaces the whole text: a step from before someone else's change would remove that change. */
  const clearHistory = useCallback(() => {
    historyRef.current = [];
    redoStackRef.current = [];
    setCanUndo(false);
    setCanRedo(false);
    persistStacks();
  }, [persistStacks]);

  // AI change tracking — persist preAiContent in sessionStorage so it survives refresh
  const preAiStorageKey = editorTextKey('ai-pre', ownerId, fileId);
  const preAiContentRef = useRef<string | null>(null);
  const [aiChangeHunks, setAiChangeHunks] = useState<DiffHunk[]>([]);

  // Reset AI tracking and restore history when navigating to a different file
  useEffect(() => {
    preAiContentRef.current = fileId ? sessionStorage.getItem(preAiStorageKey) : null;
    setAiChangeHunks([]);
    // Restore persisted history for this file
    try {
      const savedH = sessionStorage.getItem(historyKey);
      const savedR = sessionStorage.getItem(redoKey);
      historyRef.current = savedH ? JSON.parse(savedH) : [];
      redoStackRef.current = savedR ? JSON.parse(savedR) : [];
    } catch {
      historyRef.current = [];
      redoStackRef.current = [];
    }
    setCanUndo(historyRef.current.length > 0);
    setCanRedo(redoStackRef.current.length > 0);
  }, [fileId]);

  // Diagnostics / debug
  const [diagnostics, setDiagnostics] = useState<DiagramDiagnostic[]>([]);
  const mobile = useIsMobile();
  // On phones the code and the diagram are two tabs. Both stay mounted at full size, so neither loses
  // its place, its undo history or its zoom while the other one is shown.
  const [phoneTab, setPhoneTab] = useLocalStorage<'code' | 'diagram'>(`${lsPrefix}:phoneTab`, 'code');
  const phonePane = (tab: 'code' | 'diagram'): React.CSSProperties => ({ position: 'absolute', inset: 0, visibility: phoneTab === tab ? 'visible' : 'hidden' });
  const phonePanel = (tab: 'code' | 'diagram') => (mobile ? { role: 'tabpanel', id: `editor-${tab}`, 'aria-labelledby': `editor-tab-${tab}` } : {});
  const [debugOpen, setDebugOpen] = useLocalStorage(`${lsPrefix}:debugOpen`, false);

  // Element visibility
  const [hiddenNodeIds, setHiddenNodeIds] = useLocalStorage<Set<string>>(`${lsPrefix}:hiddenNodes`, new Set<string>());
  const [hiddenEdgeIds, setHiddenEdgeIds] = useLocalStorage<Set<string>>(`${lsPrefix}:hiddenEdges`, new Set<string>());

  // Legend visibility
  const [showLegend, setShowLegend] = useLocalStorage(`${lsPrefix}:legendOpen`, false);

  // Cross-selection between diagram and element panel
  const [diagramSelectedNodeId, setDiagramSelectedNodeId] = useState<string | null>(null);
  const [diagramSelectedEdgeId, setDiagramSelectedEdgeId] = useState<string | null>(null);

  const diagramNodes = (diagram?.children.filter((c): c is SNode => c.type === 'node') ?? []);
  const diagramEdges = (diagram?.children.filter((c): c is SEdge => c.type === 'edge') ?? []);

  // Prune stale hidden IDs when diagram model changes
  useEffect(() => {
    if (!diagram) return;
    const validNodeIds = new Set(diagramNodes.map(n => n.id));
    const validEdgeIds = new Set(diagramEdges.map(e => e.id));
    setHiddenNodeIds(prev => {
      const pruned = new Set([...prev].filter(id => validNodeIds.has(id)));
      return pruned.size === prev.size ? prev : pruned;
    });
    setHiddenEdgeIds(prev => {
      const pruned = new Set([...prev].filter(id => validEdgeIds.has(id)));
      return pruned.size === prev.size ? prev : pruned;
    });
  }, [diagram]);

  const toggleNode = useCallback((id: string) => {
    setHiddenNodeIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const toggleGroup = useCallback((ids: string[], visible: boolean) => {
    setHiddenNodeIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => visible ? next.delete(id) : next.add(id));
      return next;
    });
  }, []);

  const diagramRef = useRef(diagram);
  useEffect(() => { diagramRef.current = diagram; }, [diagram]);

  const toggleAll = useCallback((visible: boolean) => {
    if (visible) {
      setHiddenNodeIds(new Set());
    } else {
      const nodes = diagramRef.current?.children.filter((c): c is SNode => c.type === 'node') ?? [];
      setHiddenNodeIds(new Set(nodes.map((n) => n.id)));
    }
  }, []);

  // Reset view: show all elements and edges, restore default layout
  const handleResetView = useCallback(() => {
    setHiddenNodeIds(new Set());
    setHiddenEdgeIds(new Set());
    setEditorOpen(true);
    setSplitPct(25);
    setViewMode('nested');
    setViewType('general');
    setShowInherited(false);
    setShowLegend(false);
    if (fileId) diagramClient.sendText(`file://${fileId}`, content, 'general', false);
  }, [fileId, content]);

  // Show only a specific node and its descendants (hide everything else)
  const handleShowOnly = useCallback((nodeId: string) => {
    const model = diagramRef.current;
    if (!model) return;
    const allNodes = model.children.filter((c): c is SNode => c.type === 'node');
    const allEdges = model.children.filter((c): c is SEdge => c.type === 'edge');
    // Build parent→children map from composition edges
    const childrenOf = new Map<string, string[]>();
    for (const e of allEdges) {
      if (e.cssClasses?.[0] === 'composition' || e.cssClasses?.[0] === 'noncomposite') {
        const siblings = childrenOf.get(e.sourceId) ?? [];
        siblings.push(e.targetId);
        childrenOf.set(e.sourceId, siblings);
      }
    }
    // Collect target + all descendants
    const keep = new Set<string>();
    const stack = [nodeId];
    while (stack.length > 0) {
      const id = stack.pop()!;
      keep.add(id);
      for (const child of childrenOf.get(id) ?? []) stack.push(child);
    }
    // Hide everything not in keep set
    setHiddenNodeIds(new Set(allNodes.filter(n => !keep.has(n.id)).map(n => n.id)));
  }, []);

  // Show only by element name (for editor context menu)
  const handleShowOnlyByName = useCallback((elementName: string) => {
    const allNodes = diagramRef.current?.children.filter((c): c is SNode => c.type === 'node') ?? [];
    const target = findNodeByName(allNodes, elementName);
    if (target) { handleShowOnly(target.id); setPhoneTab('diagram'); }
  }, [handleShowOnly, setPhoneTab]);

  // Navigate to an element's code by name
  const handleGoToCode = useCallback((elementName: string) => {
    setPhoneTab('code');
    const allNodes = diagramRef.current?.children.filter((c): c is SNode => c.type === 'node') ?? [];
    const target = findNodeByName(allNodes, elementName);
    if (target) {
      const range = getNodeSourceRange(target);
      if (range) {
        monacoRef.current?.revealRange(
          range.start.line + 1, range.start.character + 1,
          range.end.line + 1, range.end.character + 1,
        );
        return;
      }
    }
    // Fallback: search the editor content for the element name
    const lines = content.split('\n');
    const defPattern = new RegExp(`\\b(?:part|attribute|port|action|state|item|connection|interface|package)\\s+(?:def\\s+)?${elementName}\\b`);
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(defPattern);
      if (match) {
        const col = (match.index ?? 0) + 1;
        monacoRef.current?.revealRange(i + 1, col, i + 1, col + match[0].length);
        return;
      }
    }
  }, [content]);

  // Navigate to a relation's code by searching for the relationship keyword
  const handleEdgeGoToCode = useCallback((edgeKind: string, sourceName?: string, targetName?: string) => {
    setPhoneTab('code');
    const lines = content.split('\n');
    // Map diagram edge kinds to SysML v2 keywords
    const kindToKeyword: Record<string, string[]> = {
      specialization: ['specializes'],
      subsetting: ['subsets'],
      redefinition: ['redefines'],
      typereference: [':'],
      dependency: ['dependency'],
      flow: ['flow'],
      succession: ['then', 'first'],
      transition: ['transition'],
      connection: ['connect'],
      satisfy: ['satisfy'],
      verify: ['verify'],
      allocate: ['allocate'],
      bind: ['bind'],
      annotate: ['annotate', 'comment', 'doc'],
    };
    const keywords = kindToKeyword[edgeKind] ?? [edgeKind];

    // Strategy 1: Find the keyword near the target name within the source element's block
    if (targetName) {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes(targetName) && keywords.some(kw => line.includes(kw))) {
          const col = line.indexOf(targetName) + 1;
          monacoRef.current?.revealRange(i + 1, col, i + 1, col + targetName.length);
          return;
        }
      }
    }

    // Strategy 2: Find the keyword near the source name
    if (sourceName) {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes(sourceName) && keywords.some(kw => line.includes(kw))) {
          const idx = keywords.reduce((best, kw) => {
            const pos = line.indexOf(kw);
            return pos >= 0 && (best < 0 || pos < best) ? pos : best;
          }, -1);
          if (idx >= 0) {
            monacoRef.current?.revealRange(i + 1, idx + 1, i + 1, idx + 1 + (keywords.find(kw => line.indexOf(kw) === idx)?.length ?? 0));
            return;
          }
        }
      }
    }

    // Strategy 3: Just find any line with the keyword
    for (const kw of keywords) {
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes(kw)) {
          const col = lines[i].indexOf(kw) + 1;
          monacoRef.current?.revealRange(i + 1, col, i + 1, col + kw.length);
          return;
        }
      }
    }
  }, [content]);

  const toggleEdge = useCallback((id: string) => {
    setHiddenEdgeIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const toggleEdgeGroup = useCallback((ids: string[], visible: boolean) => {
    setHiddenEdgeIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => visible ? next.delete(id) : next.add(id));
      return next;
    });
  }, []);

  // View mode: nested (compound layout) or tree (flat BDD-style)
  const [viewMode, setViewMode] = useLocalStorage<'nested' | 'tree'>(`${lsPrefix}:viewMode`, 'nested');

  // SysML v2 standard view type
  const [viewType, setViewType] = useLocalStorage<ViewType>(`${lsPrefix}:viewType`, 'general');

  // Reset diagram selection when switching file or view type — a stale selection
  // references node/edge ids that don't exist in the new model (Bug-RENDER-01, Defect #3).
  // Keyed on fileId+viewType (not the model object, which changes on every re-parse).
  useEffect(() => {
    setDiagramSelectedNodeId(null);
    setDiagramSelectedEdgeId(null);
  }, [fileId, viewType]);

  // Show inherited features toggle
  const [showInherited, setShowInherited] = useLocalStorage(`${lsPrefix}:showInherited`, false);

  // AI assistant open/close
  const [aiOpen, setAiOpen] = useLocalStorage(`${lsPrefix}:aiOpen`, false);
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [projectName, setProjectName] = useState('');
  const [siblingFiles, setSiblingFiles] = useState<SysMLFile[]>([]);
  const [fileSwitcherOpen, setFileSwitcherOpen] = useState(false);
  /** Set by the diagram; null while nothing is drawn. */
  const exportDiagram = useRef<((format: 'png' | 'svg') => void) | null>(null);

  // Element locks
  const [locks, setLocks] = useState<ElementLock[]>([]);
  const [lockBarOpen, setLockBarOpen] = useState(false);
  const currentUserId = useAuthStore((s) => s.user?.id);
  const [isStartupProject, setIsStartupProject] = useState(false);
  const [checkoutWarning, setCheckoutWarning] = useState(false);
  const checkoutWarningTimer = useRef<ReturnType<typeof setTimeout>>();

  const showCheckoutWarning = useCallback(() => {
    if (!isStartupProject || !readOnly) return;
    setCheckoutWarning(true);
    clearTimeout(checkoutWarningTimer.current);
    checkoutWarningTimer.current = setTimeout(() => setCheckoutWarning(false), 3000);
  }, [isStartupProject, readOnly]);
  const fileSwitcherRef = useRef<HTMLDivElement>(null);
  const addRecentEntry = useRecentFilesStore((s) => s.addEntry);

  // Editor open/close
  const [editorOpen, setEditorOpen] = useLocalStorage(`${lsPrefix}:editorOpen`, true);
  const lastSplitPct = useRef(50); // remember split before closing

  // Resizable split pane state
  // Side by side on wide screens (editor % width); two tabs on phones.
  const [splitPct, setSplitPct] = useLocalStorage(`${lsPrefix}:splitPct`, 25);
  const isDragging = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const dividerCleanupRef = useRef<(() => void) | null>(null);

  const startDrag = useCallback(() => {
    dividerCleanupRef.current?.();
    isDragging.current = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (point: { clientX: number }) => {
      if (!isDragging.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const pct = ((point.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.min(100 - MIN_PANE_PCT, Math.max(MIN_PANE_PCT, pct)));
    };

    const onMouseMove = (ev: MouseEvent) => onMove(ev);
    const onTouchMove = (ev: TouchEvent) => { ev.preventDefault(); onMove(ev.touches[0]); };

    const cleanup = () => {
      isDragging.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', cleanup);
      dividerCleanupRef.current = null;
    };

    dividerCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', cleanup);
  }, [setSplitPct]);

  const onDividerMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    startDrag();
  }, [startDrag]);

  const onDividerTouchStart = useCallback((e: React.TouchEvent) => {
    e.preventDefault();
    startDrag();
  }, [startDrag]);

  // False once another file is opened: the diagram connection is shared, so a late answer must not use it.
  const openRef = useRef(true);
  useEffect(() => {
    openRef.current = true;
    return () => { openRef.current = false; };
  }, []);

  useEffect(() => {
    diagramClient.connect();
    const unsub = diagramClient.onModel((model, diags) => { setDiagram(model); setDiagnostics(diags); });
    const unsubErr = diagramClient.onError((msg) => {
      console.error('[Diagram]', msg);
      setDiagnostics([{ severity: 'error', message: msg, line: 1, column: 1 }]);
    });
    const unsubClear = diagramClient.onClear(() => setDiagram(null));
    return () => { unsub(); unsubErr(); unsubClear(); diagramClient.disconnect(); dividerCleanupRef.current?.(); };
  }, []);

  useEffect(() => {
    if (!projectId || !fileId) return;
    // System projects are read-only for non-admin users
    const isAdmin = useAuthStore.getState().user?.role === 'admin';
    api.projects.get(projectId)
      .then((p) => {
        setProjectName(p.name);
        if (p.isSystem && !isAdmin) setReadOnly(true);
        if (p.shareRole === 'VIEWER') setReadOnly(true); // shared with the user to view only
        if (p.projectType === 'STARTUP') {
          setIsStartupProject(true);
          setReadOnly(true); // read-only until user checks out elements
        }
      })
      .catch(() => {});
    api.files.get(projectId, fileId)
      .then((f) => {
        if (!openRef.current) return;
        setFile(f);
        setContent(f.content);
        loaded(f.content);
        if (sessionStorage.getItem(versionKey) !== (f.version ?? '')) { clearHistory(); clearAiTracking(); }
        setVersion(f.version);
        diagramClient.sendText(`file://${fileId}`, f.content, viewType, showInherited);
        // Restore AI change highlighting if preAiContent was persisted
        const savedPreAi = sessionStorage.getItem(preAiStorageKey);
        if (savedPreAi && savedPreAi !== f.content) {
          preAiContentRef.current = savedPreAi;
          setAiChangeHunks(computeDiffHunks(savedPreAi, f.content));
        } else if (savedPreAi) {
          // Content matches pre-AI — no changes to review
          sessionStorage.removeItem(preAiStorageKey);
          preAiContentRef.current = null;
        }
        void offerDraft(f);
      })
      .catch((e) => setError(e.message));
    // Fetch sibling files for file switcher
    api.files.list(projectId)
      .then((list) => setSiblingFiles(list.sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => {});
  }, [projectId, fileId, attempt]);

  // Set of element names locked by the current user
  const myLockedElements = useMemo(() => {
    const set = new Set<string>();
    for (const l of locks) {
      if (l.lockedBy === currentUserId) set.add(l.elementName);
    }
    return set;
  }, [locks, currentUserId]);

  /** The text may be changed: also with an element checked out (MonacoEditor keeps the rest as it is). */
  const canWrite = !readOnly || myLockedElements.size > 0;
  const undoable = canUndo && canWrite;
  const redoable = canRedo && canWrite;

  // For startup projects: editable only when user has checked-out elements
  useEffect(() => {
    if (!isStartupProject) return;
    const hasMyLocks = locks.some(l => l.lockedBy === currentUserId);
    setReadOnly(!hasMyLocks);
  }, [locks, isStartupProject, currentUserId]);

  // Fetch and poll element locks
  const fetchLocks = useCallback(async () => {
    if (!projectId || !fileId) return;
    try {
      const list = await api.elementLocks.list(projectId, fileId);
      setLocks(list);
    } catch { /* ignore */ }
  }, [projectId, fileId]);

  useEffect(() => {
    fetchLocks();
    return pollWhileVisible(fetchLocks, 15_000);
  }, [fetchLocks]);

  const handleCheckOut = async (elementName: string) => {
    if (!projectId || !fileId) return;
    setNotice('');
    try {
      const lock = await api.elementLocks.checkOut(projectId, fileId, elementName);
      setLocks(prev => [...prev, lock]);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : tr('editor.err_check_out'));
    }
  };

  const handleCheckIn = async (elementName: string) => {
    if (!projectId || !fileId) return;
    const save = await confirmDialog({ message: tr('editor.confirm_save_and_check_in', { element: elementName }) });
    if (!save) return;
    setNotice('');
    try {
      // The text now, not when the question was asked: an AI edit may have arrived meanwhile.
      await saveNow(contentRef.current);
      await api.elementLocks.checkIn(projectId, fileId, elementName);
      setLocks(prev => prev.filter(l => l.elementName !== elementName));
    } catch (e) {
      setNotice(e instanceof HeldError ? tr(held() === 'changed' ? 'editor.changed_by_other' : 'editor.save_first') : e instanceof Error ? e.message : tr('editor.err_check_in'));
    }
  };

  const handleRequestLock = async (elementName: string) => {
    if (!fileId) return;
    setNotice('');
    try {
      await api.notifications.create(elementName, fileId);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : tr('editor.err_send_lock_request'));
    }
  };

  /** Shows a version someone else saved; unsaved text stays, see reread. */
  const lookForOtherVersion = async () => {
    if (!projectId || !fileId) return;
    try {
      const known = versionRef.current;
      const latest = await api.files.get(projectId, fileId);
      // Nothing new, or this page saved or loaded meanwhile and the answer is older than that
      if (!openRef.current || !known || versionRef.current !== known || latest.version === known) return;
      const next = reread(latest.content);
      if (next === 'keep') {
        versionRef.current = latest.version;
        setNotice(tr('editor.changed_by_other'));
      } else if (next === 'show') {
        showOtherVersion(latest);
        diagramClient.sendText(`file://${fileId}`, latest.content, viewType, showInherited);
      }
    } catch { /* ignore */ }
  };
  const lookRef = useRef(lookForOtherVersion);
  lookRef.current = lookForOtherVersion;

  // Poll for changes by other users, also while elements are checked out
  useEffect(() => {
    if (!projectId || !fileId || !isStartupProject) return;
    return pollWhileVisible(() => { void lookRef.current(); }, 10_000); // poll every 10 seconds
  }, [projectId, fileId, isStartupProject]);

  // Record recent file visit once both file and project name are loaded
  useEffect(() => {
    if (file && projectName && projectId && fileId) {
      addRecentEntry({ projectId, projectName, fileId, fileName: file.name });
    }
  }, [file, projectName]);

  // Click-outside to close file switcher
  useEffect(() => {
    if (!fileSwitcherOpen) return;
    const handle = (e: MouseEvent) => {
      if (fileSwitcherRef.current && !fileSwitcherRef.current.contains(e.target as Node)) setFileSwitcherOpen(false);
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [fileSwitcherOpen]);

  // Re-fetch file content after AI edits the file on the server
  // Stable ref for content — used by handleAiFileEdited to avoid re-creating
  // the callback (and tearing down the SSE EventSource) on every keystroke.
  const contentRef = useRef(content);
  contentRef.current = content;
  const diagramOptsRef = useRef({ viewType, showInherited });
  diagramOptsRef.current = { viewType, showInherited };

  // Give the diagram service the project's other files, so `import Sibling::*`
  // resolves in the editor as it does in MCP get_diagnostics.
  useEffect(() => {
    if (!projectId || !fileId) return;
    let cancelled = false;
    (async () => {
      const context = await api.files.context(projectId, fileId);
      if (cancelled) return;
      diagramClient.setContext(context);
      if (contentRef.current) {
        const { viewType: vt, showInherited: si } = diagramOptsRef.current;
        diagramClient.sendText(`file://${fileId}`, contentRef.current, vt, si);
      }
    })().catch(() => { /* no context: sibling imports stay unresolved */ });
    return () => { cancelled = true; diagramClient.setContext(null); };
  }, [projectId, fileId, attempt]);

  const handleAiFileEdited = useCallback(async () => {
    if (!projectId || !fileId) return;
    try {
      const f = await api.files.get(projectId, fileId);
      if (!openRef.current) return;
      const currentContent = contentRef.current;
      // Push current content to undo history before AI edit
      pushHistory(currentContent);
      // Save pre-edit content for revert (only on the first AI edit in a sequence)
      if (preAiContentRef.current === null) {
        preAiContentRef.current = currentContent;
        sessionStorage.setItem(preAiStorageKey, currentContent);
      }
      if (held()) setNotice(''); // it was about the text that is replaced now
      const hunks = computeDiffHunks(preAiContentRef.current, f.content);
      setAiChangeHunks(hunks);
      setFile(f);
      setContent(f.content);
      loaded(f.content);
      setVersion(f.version);
      checkPartNumbers();
      // Use executeEdits to preserve undo stack (Ctrl+Z works)
      monacoRef.current?.setContentWithUndo(f.content);
      diagramClient.sendText(`file://${fileId}`, f.content, viewType, showInherited);
    } catch {
      // Silently ignore — file may have been deleted
    }
  }, [projectId, fileId, viewType, showInherited, preAiStorageKey, pushHistory, checkPartNumbers, loaded]);

  const clearAiTracking = useCallback(() => {
    preAiContentRef.current = null;
    sessionStorage.removeItem(preAiStorageKey);
    setAiChangeHunks([]);
  }, [preAiStorageKey]);

  // ─── Follow MCP edits (Claude Desktop, Cursor, etc.) ──────────────────
  const aiEditedRef = useRef(handleAiFileEdited);
  aiEditedRef.current = handleAiFileEdited;
  useEffect(() => {
    if (!projectId || !fileId) return;
    return followFile({
      projectId, fileId,
      onUpdate: () => { void aiEditedRef.current(); },
      onBack: () => { void lookRef.current(); },
    });
  }, [projectId, fileId]);

  const handleAcceptAiChange = useCallback((hunkId: string | 'all') => {
    if (hunkId === 'all') {
      clearAiTracking();
    } else {
      setAiChangeHunks(prev => {
        const next = prev.filter(h => h.id !== hunkId);
        if (next.length === 0) clearAiTracking();
        return next;
      });
    }
  }, [clearAiTracking]);

  const handleRevertAiChange = useCallback((hunkId: string | 'all') => {
    const preContent = preAiContentRef.current;
    if (!preContent || !canWrite) return;

    if (hunkId === 'all') {
      // Revert all — restore original content
      clearAiTracking();
      setContent(preContent);
      saveNow(preContent).catch((e) => console.error('Save failed:', e)); // the status bar says so too
      monacoRef.current?.setContentWithUndo(preContent);
      diagramClient.sendText(`file://${fileId}`, preContent, viewType, showInherited);
    } else {
      // Revert individual hunk — splice old lines back in
      const hunk = aiChangeHunks.find(h => h.id === hunkId);
      if (!hunk) return;

      const lines = content.split('\n');
      if (hunk.newEndLine > 0) {
        lines.splice(hunk.newStartLine - 1, hunk.newEndLine - hunk.newStartLine + 1, ...hunk.oldLines);
      } else {
        lines.splice(hunk.newStartLine - 1, 0, ...hunk.oldLines);
      }
      const newContent = lines.join('\n');

      // Recompute hunks against original pre-AI content
      const newHunks = computeDiffHunks(preContent, newContent);
      if (newHunks.length === 0) {
        clearAiTracking();
      } else {
        setAiChangeHunks(newHunks);
      }
      setContent(newContent);
      saveNow(newContent).catch((e) => console.error('Save failed:', e)); // the status bar says so too
      monacoRef.current?.setContentWithUndo(newContent);
      diagramClient.sendText(`file://${fileId}`, newContent, viewType, showInherited);
    }
  }, [content, aiChangeHunks, projectId, fileId, viewType, showInherited, clearAiTracking, saveNow, canWrite]);

  // ─── Undo / Redo handlers (must be after clearAiTracking) ──────────────
  const handleUndo = useCallback(() => {
    const h = historyRef.current;
    if (h.length === 0 || !canWrite) return;
    const prev = h.pop()!;
    redoStackRef.current.push(content);
    setCanUndo(h.length > 0);
    setCanRedo(true);
    persistStacks();
    setContent(prev);
    saveNow(prev).catch((e) => console.error('Save failed:', e)); // the status bar says so too
    monacoRef.current?.setContentWithUndo(prev);
    diagramClient.sendText(`file://${fileId}`, prev, viewType, showInherited);
    const preContent = preAiContentRef.current;
    if (preContent) {
      if (prev === preContent) {
        clearAiTracking();
      } else {
        const newHunks = computeDiffHunks(preContent, prev);
        setAiChangeHunks(newHunks.length > 0 ? newHunks : []);
        if (newHunks.length === 0) clearAiTracking();
      }
    }
  }, [content, projectId, fileId, viewType, showInherited, clearAiTracking, persistStacks, saveNow, canWrite]);

  const handleRedo = useCallback(() => {
    const r = redoStackRef.current;
    if (r.length === 0 || !canWrite) return;
    const next = r.pop()!;
    historyRef.current.push(content);
    setCanUndo(true);
    setCanRedo(r.length > 0);
    persistStacks();
    setContent(next);
    saveNow(next).catch((e) => console.error('Save failed:', e)); // the status bar says so too
    monacoRef.current?.setContentWithUndo(next);
    diagramClient.sendText(`file://${fileId}`, next, viewType, showInherited);
    const preContent = preAiContentRef.current;
    if (preContent) {
      if (next === preContent) {
        clearAiTracking();
      } else {
        const newHunks = computeDiffHunks(preContent, next);
        setAiChangeHunks(newHunks.length > 0 ? newHunks : []);
        if (newHunks.length === 0) clearAiTracking();
      }
    }
  }, [content, projectId, fileId, viewType, showInherited, clearAiTracking, persistStacks, saveNow, canWrite]);

  const handleChange = useCallback((value: string) => {
    // Allow edits when user has checked-out elements (MonacoEditor handles per-element restriction)
    if (!canWrite) return;
    setContent(value);
    // Send text to diagram-service for server-side parsing → BDD generation
    diagramClient.sendText(`file://${fileId}`, value, viewType, showInherited);

    // If user edits while AI changes are pending (e.g. Ctrl+Z undo), recompute hunks
    const preContent = preAiContentRef.current;
    if (preContent) {
      if (value === preContent) {
        // User undid all AI changes
        clearAiTracking();
      } else {
        const newHunks = computeDiffHunks(preContent, value);
        setAiChangeHunks(newHunks.length > 0 ? newHunks : []);
        if (newHunks.length === 0) clearAiTracking();
      }
    }

    // Debounced autosave — push snapshot before saving. Text the server already has (an AI edit) is not sent again.
    edited(value, () => pushHistory(content));
  }, [fileId, canWrite, viewType, showInherited, clearAiTracking, content, pushHistory, edited]);

  const handleSave = async () => {
    if (!projectId || !fileId || !canWrite) return;
    if (held() === 'changed') {
      const choice = await chooseDialog({
        message: tr('editor.choose_version', { file: file?.name }),
        options: [tr('editor.choose_mine'), tr('editor.choose_theirs')],
      });
      if (choice === null || !openRef.current) return;
      if (choice === 1) { await takeOtherVersion(); return; }
    }
    setNotice('');
    try {
      await saveNow(contentRef.current, true);
    } catch (e) {
      if (e instanceof HeldError) return; // changed once more: the notice says so
      setNotice(e instanceof Error ? e.message : tr('editor.err_save'));
    }
  };

  /** Someone else's version takes the place of the text on screen. */
  const showOtherVersion = (latest: SysMLFile) => {
    clearHistory();
    clearAiTracking();
    setVersion(latest.version);
    setFile(latest);
    setContent(latest.content);
    contentRef.current = latest.content;
  };

  const takeOtherVersion = async () => {
    if (!projectId || !fileId) return;
    try {
      const latest = await api.files.get(projectId, fileId);
      if (!openRef.current) return;
      loaded(latest.content);
      showOtherVersion(latest);
      setNotice('');
      diagramClient.sendText(`file://${fileId}`, latest.content, viewType, showInherited);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : tr('editor.err_save'));
    }
  };

  /** Text that was not saved when this file was left in this tab: shown again only if the user wants it. */
  const offerDraft = async (f: SysMLFile) => {
    const left = draft.read();
    if (!left) return;
    if (left.text === f.content) { draft.clear(); return; } // its save had arrived after all
    const changed = left.version !== (f.version ?? null);
    const choice = await chooseDialog({
      message: tr(changed ? 'editor.draft_found_changed' : 'editor.draft_found', { file: f.name }),
      options: [tr('editor.draft_restore'), tr('editor.draft_delete')],
    });
    if (choice === null || !openRef.current) return; // asked again when the file is next opened
    draft.clear();
    if (choice !== 0) return;
    if (!changed) pushHistory(contentRef.current);
    setContent(left.text);
    hold(left.text, changed ? 'changed' : 'draft');
    setNotice(tr(changed ? 'editor.draft_restored_changed' : 'editor.draft_restored'));
    diagramClient.sendText(`file://${fileId}`, left.text, viewType, showInherited);
  };

  const saveBeforeLeaving = () =>
    Promise.race([flush(), new Promise((_, no) => { setTimeout(() => no(new Error('timeout')), SIGN_OUT_SAVE_MS); })]);

  /** Opening another project: save first; text that could not be saved stays in this tab as a draft, if the user goes. */
  const beforeLeave = () => saveBeforeLeaving().then(() => true, () =>
    confirmDialog({ message: tr('editor.confirm_leave_unsaved', { file: file?.name }), danger: true }));

  /** Signing out: save first; false when the user would rather stay than lose text that could not be saved. */
  const beforeSignOut = async () => {
    try {
      await saveBeforeLeaving();
      return true;
    } catch {
      if (!(await confirmDialog({ message: tr('editor.confirm_sign_out_unsaved', { file: file?.name }), danger: true }))) return false;
      loaded(contentRef.current); // given up: neither sent nor kept
      return true;
    }
  };

  if (error) {
    return (
      <div style={{ padding: 32, color: '#f48771' }}>
        <div role="alert">{error}</div>
        <button type="button" onClick={() => { setError(''); setAttempt((n) => n + 1); }}
          style={{ marginTop: 12, padding: '8px 14px', fontSize: 13, borderRadius: 4, cursor: 'pointer', border: `1px solid ${t.btnBorder}`, background: t.btnBg, color: t.text }}>{tr('project_address.retry')}</button>
      </div>
    );
  }
  if (!file) return <div style={{ padding: 32, color: '#666' }}>{tr('common.loading')}</div>;

  // Next to Save; on phones, where the top bar has no room, in the status bar
  const saveState = (
    <span style={{
      fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0, color: mobile ? '#fff' : t.textSecondary,
      ...(saveStatus === 'failed' ? { background: t.error, color: '#fff', padding: '2px 6px', borderRadius: 3 } : {}),
    }}>
      {saving ? tr('common.saving')
        : saveStatus === 'failed' ? tr('editor.save_failed')
        : saveStatus === 'unsaved' ? tr('editor.unsaved')
        : tr('common.saved')}
    </span>
  );

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: t.bg }}>
      <Header
        project={{ id: projectId, name: projectName }}
        beforeLeave={beforeLeave}
        title={`${file.name}${readOnly ? (isStartupProject ? tr('editor.check_out_to_edit_suffix') : tr('editor.read_only_suffix')) : ''}`}
        titleExtra={(
          <div
            ref={fileSwitcherRef}
            style={{ position: 'relative', display: 'inline-flex' }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || !fileSwitcherOpen) return;
              setFileSwitcherOpen(false);
              e.currentTarget.querySelector('button')?.focus();
            }}
            onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setFileSwitcherOpen(false); }}
          >
            <button
              type="button"
              aria-expanded={fileSwitcherOpen}
              aria-label={tr('editor.switch_file_title')}
              onClick={() => setFileSwitcherOpen((v) => !v)}
              style={{
                background: 'transparent', border: 'none', color: t.textSecondary,
                cursor: 'pointer', fontSize: 10, padding: '2px 4px', borderRadius: 3,
                display: 'flex', alignItems: 'center', ...(mobile ? { minHeight: 24 } : {}),
              }}
              onMouseEnter={(e) => { e.currentTarget.style.color = t.info; }}
              onMouseLeave={(e) => { e.currentTarget.style.color = t.textSecondary; }}
              title={tr('editor.switch_file_title')}
            >{fileSwitcherOpen ? '\u25B2' : '\u25BC'}</button>
            {fileSwitcherOpen && (
              <div style={{
                position: 'absolute', top: 28, left: -8, zIndex: 9999,
                background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6,
                boxShadow: t.shadow, minWidth: 220, maxWidth: 340, padding: '4px 0', maxHeight: 'calc(100vh - 80px)', overflowY: 'auto',
              }}>
                {siblingFiles.length > 1 && <div style={{ padding: '6px 12px', color: t.textMuted, fontSize: 11 }}>
                  {tr('editor.project_files_header', { project: projectName })}
                </div>}
                {siblingFiles.length > 1 && siblingFiles.map((sf) => (
                  <button
                    type="button"
                    key={sf.id}
                    aria-current={sf.id === fileId ? 'page' : undefined}
                    onClick={() => {
                      if (sf.id !== fileId) navigate(`/projects/${projectId}/files/${sf.id}`);
                      setFileSwitcherOpen(false);
                    }}
                    style={{
                      width: '100%', border: 'none', fontFamily: 'inherit', textAlign: 'left',
                      padding: '7px 12px', cursor: sf.id === fileId ? 'default' : 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      background: sf.id === fileId ? t.accentBg : 'transparent',
                      fontWeight: sf.id === fileId ? 600 : 400,
                    }}
                    onMouseEnter={(e) => { if (sf.id !== fileId) e.currentTarget.style.background = t.bgHover; }}
                    onMouseLeave={(e) => { if (sf.id !== fileId) e.currentTarget.style.background = sf.id === fileId ? t.accentBg : 'transparent'; }}
                  >
                    <span style={{ color: sf.id === fileId ? t.info : t.success, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {sf.name}
                    </span>
                    <span style={{ color: t.textDim, fontSize: 10, flexShrink: 0, marginLeft: 8 }}>
                      {(sf.size / 1024).toFixed(1)} KB
                    </span>
                  </button>
                ))}
                {siblingFiles.length > 1 && <div style={{ borderTop: `1px solid ${t.border}`, margin: '4px 0' }} />}
                <div style={{ padding: '6px 12px', color: t.textMuted, fontSize: 11 }}>{tr('diagram.export_title')}</div>
                {(['png', 'svg'] as const).map((format) => (
                  <button
                    key={format} type="button" disabled={!exportDiagram.current}
                    onClick={() => { exportDiagram.current?.(format); setFileSwitcherOpen(false); }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = t.bgHover; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                    style={{ width: '100%', border: 'none', background: 'transparent', fontFamily: 'inherit', fontSize: 12, textAlign: 'left', padding: '7px 12px', justifyContent: 'flex-start', cursor: exportDiagram.current ? 'pointer' : 'default', color: exportDiagram.current ? t.text : t.textDim }}
                  >{tr(`diagram.export_as_${format}`)}</button>
                ))}
              </div>
            )}
          </div>
        )}
        status={mobile ? undefined : saveState}
        showSave={!readOnly}
        onSave={handleSave}
        beforeSignOut={beforeSignOut}
        saving={saving}
      />
      {notice && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', background: t.errorBg, color: t.error, borderBottom: `1px solid ${t.border}`, fontSize: 13, flexShrink: 0 }}>
          <span style={{ flex: 1, wordBreak: 'break-word' }}>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label={tr('common.close')} title={tr('common.close')}
            style={{ background: 'none', border: 'none', color: t.error, cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: 4 }}>&times;</button>
        </div>
      )}
      {/* ── Checkout warning toast ───────────────────────────────── */}
      {checkoutWarning && (
        <div style={{
          position: 'fixed', top: 60, left: '50%', transform: 'translateX(-50%)',
          zIndex: 10000, background: t.warning, color: '#fff',
          padding: '10px 20px', borderRadius: 6, fontSize: 13, fontWeight: 600,
          boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
          display: 'flex', alignItems: 'center', gap: 8,
          animation: 'fadeIn 0.2s ease',
        }}>
          &#128274; {tr('editor.checkout_warning')}
        </div>
      )}
      {/* ── Other users' locks bar (minimal) ─────────────────────── */}
      {(() => {
        const otherLocks = locks.filter(l => l.lockedBy !== currentUserId);
        if (otherLocks.length === 0) return null;
        return (
          <div style={{ background: t.bgTertiary, borderBottom: `1px solid ${t.border}`, padding: '0 12px', flexShrink: 0 }}>
            <button
              type="button"
              aria-expanded={lockBarOpen}
              onClick={() => setLockBarOpen(v => !v)}
              style={{ width: '100%', background: 'none', border: 'none', fontFamily: 'inherit', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0', cursor: 'pointer', fontSize: 10, color: t.textMuted }}
            >
              <span style={{ color: t.warning }}>&#128274;</span>
              <span>{tr('editor.locked_by_others_count', { count: otherLocks.length })}</span>
              <span style={{ fontSize: 8 }}>{lockBarOpen ? '\u25B2' : '\u25BC'}</span>
            </button>
            {lockBarOpen && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingBottom: 4 }}>
                {otherLocks.map(lock => (
                  <span key={lock.id} style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                    background: 'rgba(245,158,11,0.12)', border: `1px solid ${t.warning}`,
                    borderRadius: 4, padding: '2px 8px', fontSize: 11, color: t.warning,
                  }}>
                    <strong>{lock.elementName}</strong>
                    <span style={{ color: t.textMuted, fontSize: 10 }}>{lock.user?.name ?? tr('editor.lock_user_unknown')}</span>
                    <button
                      onClick={() => handleRequestLock(lock.elementName)}
                      style={{ background: 'none', border: 'none', color: t.warning, cursor: 'pointer', fontSize: 10, padding: '0 2px', textDecoration: 'underline' }}
                      title={tr('editor.request_element_title')}
                    >
                      {tr('editor.request_btn')}
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })()}
      {mobile && (
        <div role="tablist" aria-label={tr('editor.phone_tabs')} style={{ display: 'flex', flexShrink: 0, background: t.bgSecondary, borderBottom: `1px solid ${t.border}` }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const next = phoneTab === 'code' ? 'diagram' : 'code';
            setPhoneTab(next);
            document.getElementById(`editor-tab-${next}`)?.focus();
          }}>
          {(['code', 'diagram'] as const).map((tab) => (
            <button key={tab} type="button" role="tab" id={`editor-tab-${tab}`} aria-controls={`editor-${tab}`} aria-selected={phoneTab === tab} tabIndex={phoneTab === tab ? 0 : -1}
              onClick={() => setPhoneTab(tab)}
              style={{ flex: 1, minHeight: 44, border: 'none', borderBottom: `2px solid ${phoneTab === tab ? t.accent : 'transparent'}`, background: 'none', color: phoneTab === tab ? t.text : t.textSecondary, fontSize: 14, fontWeight: phoneTab === tab ? 600 : 400, fontFamily: 'inherit', cursor: 'pointer' }}>
              {tr(`editor.phone_tab_${tab}`)}
            </button>
          ))}
        </div>
      )}
      {/* ── Main layout ─────────────────────────────────────────── */}
      <div ref={containerRef} style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative' }}>
          {/* Editor pane */}
          <div {...phonePanel('code')} style={{
            ...(mobile
              ? phonePane('code')
              : { width: editorOpen ? `${splitPct}%` : 0, transition: 'width 0.2s ease' }),
            flexShrink: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}>
            <PartNumberNotice report={partNumbers}
              onSelect={(i) => monacoRef.current?.revealRange(i.line, i.column, i.endLine, i.endColumn)} />
            <div style={{ flex: 1, overflow: 'hidden' }}>
              <MonacoEditor
                ref={monacoRef}
                value={content}
                onChange={handleChange}
                readOnly={readOnly}
                onReadOnlyEdit={isStartupProject ? showCheckoutWarning : undefined}
                onCheckOut={handleCheckOut}
                onCheckIn={handleCheckIn}
                myLockedElements={myLockedElements}
                onShowOnly={handleShowOnlyByName}
                aiChangeHunks={aiChangeHunks}
                onAcceptAiChange={handleAcceptAiChange}
                onRevertAiChange={handleRevertAiChange}
                markers={diagnostics.map((d): EditorMarker => ({
                  severity: d.severity,
                  message: d.message,
                  line: d.line,
                  column: d.column,
                  endLine: d.endLine,
                  endColumn: d.endColumn,
                  fixes: d.fixes as EditorMarkerFix[] | undefined,
                }))}
              />
            </div>
            {/* Debug / Problems panel */}
            {debugOpen && (
              <div style={{
                height: 160, flexShrink: 0, background: t.bg,
                borderTop: `1px solid ${t.border}`, overflow: 'auto', fontSize: 12,
              }}>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '3px 10px', background: t.bgTertiary,
                  borderBottom: `1px solid ${t.border}`, position: 'sticky', top: 0,
                }}>
                  <span style={{ color: t.text, fontWeight: 600, fontSize: 11, textTransform: 'uppercase' }}>{tr('editor.problems_panel')}</span>
                  <span style={{ color: t.textSecondary, fontSize: 11 }}>
                    {tr('editor.problems_errors_warnings', {
                      errors: diagnostics.filter(d => d.severity === 'error').length,
                      warnings: diagnostics.filter(d => d.severity === 'warning').length,
                    })}
                  </span>
                </div>
                {diagnostics.length === 0 ? (
                  <div style={{ padding: '8px 12px', color: t.textDim, fontStyle: 'italic' }}>{tr('editor.no_problems')}</div>
                ) : (
                  diagnostics.map((d, i) => (
                    <div key={i} style={{
                      padding: '4px 12px 6px', borderBottom: `1px solid ${t.borderLight}`,
                      background: d.severity === 'error' ? t.errorBg : d.severity === 'warning' ? '#fff8e1' : 'transparent',
                    }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                        <span style={{ color: d.severity === 'error' ? t.error : d.severity === 'warning' ? t.warning : t.info, flexShrink: 0, fontSize: 14 }}>
                          {d.severity === 'error' ? '✕' : d.severity === 'warning' ? '⚠' : 'ℹ'}
                        </span>
                        <span
                          style={{ color: t.text, flex: 1, cursor: 'pointer' }}
                          onClick={() => monacoRef.current?.revealRange(d.line, d.column, d.endLine ?? d.line, d.endColumn ?? d.column + 1)}
                        >{d.message}</span>
                        <span style={{ color: t.textDim, whiteSpace: 'nowrap' }}>{tr('editor.problems_line_col', { line: d.line, col: d.column })}</span>
                      </div>
                      {d.fixes && d.fixes.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingLeft: 22, marginTop: 4 }}>
                          {d.fixes.map((fix, fi) => (
                            <button
                              key={fi}
                              onClick={() => monacoRef.current?.applyFix(
                                d.line, d.column, d.endLine ?? d.line, d.endColumn ?? d.column + 1, fix.newText,
                              )}
                              title={tr('editor.apply_fix_title', { title: fix.title })}
                              style={{
                                background: t.accent, border: `1px solid ${t.accentHover}`, borderRadius: 3,
                                color: '#fff', fontSize: 10, padding: '1px 6px', cursor: 'pointer',
                              }}
                            >
                              {'\u26A1'} {fix.title}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Divider with toggle button */}
          {!mobile && <div style={{
            width: 22, flexDirection: 'column', borderLeft: `1px solid ${t.border}`, borderRight: `1px solid ${t.border}`,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            background: t.bgSecondary,
            position: 'relative',
            zIndex: 1,
          }}>
            {/* Drag handle — only active when editor is open */}
            {editorOpen && (
              <div
                onMouseDown={onDividerMouseDown}
                onTouchStart={onDividerTouchStart}
                style={{
                  position: 'absolute', inset: 0,
                  cursor: 'col-resize',
                  touchAction: 'none',
                }}
                onMouseEnter={e => (e.currentTarget.style.background = '#007acc22')}
                onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
              />
            )}
            {/* Toggle button centered on divider */}
            <button
              onClick={() => {
                if (editorOpen) {
                  lastSplitPct.current = splitPct;
                  setEditorOpen(false);
                } else {
                  setSplitPct(lastSplitPct.current);
                  setEditorOpen(true);
                }
              }}
              title={editorOpen ? tr('editor.close_editor_title') : tr('editor.open_editor_title')}
              style={{
                position: 'relative', zIndex: 2,
                marginTop: 'auto', marginBottom: 'auto',
                background: t.btnBg, border: 'none',
                color: t.text, cursor: 'pointer',
                width: 18, height: 32, borderRadius: 3,
                fontSize: 12, display: 'flex', alignItems: 'center',
                justifyContent: 'center', padding: 0,
                lineHeight: 1,
              }}
              onMouseEnter={e => (e.currentTarget.style.background = t.statusBar)}
              onMouseLeave={e => (e.currentTarget.style.background = t.btnBg)}
            >
              {editorOpen ? '\u2039' : '\u203A'}
            </button>
          </div>}

          {/* Diagram pane: element panel + viewer + AI panel */}
          <div {...phonePanel('diagram')} style={{ ...(mobile ? phonePane('diagram') : { flex: 1, minHeight: 0 }), display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            {/* Diagram toolbar */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '3px 10px',
              background: t.bgSecondary, borderBottom: `1px solid ${t.border}`, flexShrink: 0,
            }}>
              <ViewPicker value={viewType} onChange={(view) => {
                setViewType(view);
                if (fileId) diagramClient.sendText(`file://${fileId}`, content, view, showInherited);
              }} />
              <span style={{ flex: 1 }} />
              <button
                onClick={() => setAiOpen((v) => !v)}
                style={{
                  background: aiOpen ? t.statusBar : t.btnBg,
                  border: '1px solid', borderColor: aiOpen ? t.statusBar : t.btnBorder,
                  borderRadius: 3, color: aiOpen ? '#fff' : t.text, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', gap: 5,
                  padding: '2px 10px', fontSize: 11, fontWeight: aiOpen ? 600 : 400,
                }}
                onMouseEnter={e => { if (!aiOpen) e.currentTarget.style.background = t.btnBgHover; }}
                onMouseLeave={e => { if (!aiOpen) e.currentTarget.style.background = t.btnBg; }}
                title={aiOpen ? tr('editor.close_ai_title') : tr('editor.open_ai_title')}
              >
                &#10022; AI
              </button>
            </div>
            <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden', position: 'relative' }}>
              <ElementPanel
                nodes={diagramNodes}
                edges={diagramEdges}
                hiddenNodeIds={hiddenNodeIds}
                hiddenEdgeIds={hiddenEdgeIds}
                onToggleNode={toggleNode}
                onToggleGroup={toggleGroup}
                onToggleAll={toggleAll}
                onToggleEdge={toggleEdge}
                onToggleEdgeGroup={toggleEdgeGroup}
                viewStorageKey={lsPrefix}
                onRestoreView={(nodes, edges) => { setHiddenNodeIds(nodes); setHiddenEdgeIds(edges); }}
                diagramSelectedNodeId={diagramSelectedNodeId}
                diagramSelectedEdgeId={diagramSelectedEdgeId}
                showLegend={showLegend}
                onToggleLegend={() => setShowLegend(!showLegend)}
                locks={locks}
                currentUserId={currentUserId}
                onCheckOut={handleCheckOut}
                onCheckIn={handleCheckIn}
                onRequestLock={handleRequestLock}
                currentViewType={viewType}
                currentViewMode={viewMode}
                currentShowInherited={showInherited}
                currentShowLegend={showLegend}
                onRestoreSettings={(s) => {
                  if (s.viewType !== undefined) { setViewType(s.viewType); if (fileId) diagramClient.sendText(`file://${fileId}`, content, s.viewType, s.showInherited ?? showInherited); }
                  if (s.viewMode !== undefined) setViewMode(s.viewMode);
                  if (s.showInherited !== undefined) { setShowInherited(s.showInherited); if (!s.viewType && fileId) diagramClient.sendText(`file://${fileId}`, content, viewType, s.showInherited); }
                  if (s.showLegend !== undefined) setShowLegend(s.showLegend);
                }}
                onGoToCode={handleGoToCode}
              />
              <DiagramViewer
                // Bug-RENDER-01 W2: remount on model-identity change (file/view switch) so React
                // tears down any reconciliation-leftover node <g> (CP-4/audit: clean prop, stale
                // keyed nodes not unmounted) and renders the new model from a clean slate.
                key={`${fileId ?? ''}:${viewType}`}
                model={diagram}
                hiddenNodeIds={hiddenNodeIds}
                hiddenEdgeIds={hiddenEdgeIds}
                storageKey={lsPrefix}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                onShowOnly={handleShowOnly}
                onResetView={handleResetView}
                onNodeSelect={(range) => {
                  monacoRef.current?.revealRange(
                    range.start.line + 1, range.start.character + 1,
                    range.end.line + 1,   range.end.character + 1,
                  );
                  if (!editorOpen) {
                    setSplitPct(lastSplitPct.current);
                    setEditorOpen(true);
                  }
                }}
                onEdgeSelect={(range) => {
                  monacoRef.current?.revealRange(
                    range.start.line + 1, range.start.character + 1,
                    range.end.line + 1,   range.end.character + 1,
                  );
                  if (!editorOpen) {
                    setSplitPct(lastSplitPct.current);
                    setEditorOpen(true);
                  }
                }}
                onEdgeGoToCode={handleEdgeGoToCode}
                onHideNode={(id) => setHiddenNodeIds((prev) => { const n = new Set(prev); n.add(id); return n; })}
                onHideEdge={(id) => setHiddenEdgeIds((prev) => { const n = new Set(prev); n.add(id); return n; })}
                onHideNodes={(ids) => setHiddenNodeIds((prev) => { const n = new Set(prev); ids.forEach(id => n.add(id)); return n; })}
                onHideEdges={(ids) => setHiddenEdgeIds((prev) => { const n = new Set(prev); ids.forEach(id => n.add(id)); return n; })}
                selectedNodeId={diagramSelectedNodeId}
                selectedEdgeId={diagramSelectedEdgeId}
                onSelectedNodeChange={setDiagramSelectedNodeId}
                onSelectedEdgeChange={setDiagramSelectedEdgeId}
                showLegend={showLegend}
                onToggleLegend={() => setShowLegend(!showLegend)}
                viewType={viewType}
                showInherited={showInherited}
                onShowInheritedChange={(v) => {
                  setShowInherited(v);
                  if (fileId) diagramClient.sendText(`file://${fileId}`, content, viewType, v);
                }}
                projectName={projectName}
                fileName={file?.name || ''}
                exportRef={exportDiagram}
                locks={locks}
                currentUserId={currentUserId}
                onCheckOut={handleCheckOut}
                onCheckIn={handleCheckIn}
                onRequestLock={handleRequestLock}
              />
              {aiOpen && (
                <AiAssistant
                  onClose={() => setAiOpen(false)}
                  projectId={projectId}
                  fileId={fileId}
                  fileContent={content}
                  fileName={file?.name}
                  onFileEdited={handleAiFileEdited}
                />
              )}
            </div>
          </div>
        </div>

      {/* ── Status bar ───────────────────────────────────────────── */}
      <div style={{
        height: 24, background: t.statusBar, display: 'flex', alignItems: 'center',
        padding: mobile ? '0 8px' : '0 12px', gap: mobile ? 6 : 12, fontSize: 12, color: '#fff', flexShrink: 0, whiteSpace: 'nowrap', overflow: 'hidden',
      }}>
        <span>SysML v2</span>
        <span style={{ opacity: 0.5 }}>|</span>
        {mobile && <>{saveState}<span style={{ opacity: 0.5 }}>|</span></>}
        <button
          onClick={handleUndo}
          disabled={!undoable}
          title={tr('editor.undo_title')}
          style={{
            background: 'none', border: 'none', color: undoable ? '#fff' : '#555',
            cursor: undoable ? 'pointer' : 'default', fontSize: 16,
            padding: '0 3px', display: 'flex', alignItems: 'center',
            fontWeight: 700, opacity: undoable ? 1 : 0.4,
          }}
        >{'\u21B6'}</button>
        <button
          onClick={handleRedo}
          disabled={!redoable}
          title={tr('editor.redo_title')}
          style={{
            background: 'none', border: 'none', color: redoable ? '#fff' : '#555',
            cursor: redoable ? 'pointer' : 'default', fontSize: 16,
            padding: '0 3px', display: 'flex', alignItems: 'center',
            fontWeight: 700, opacity: redoable ? 1 : 0.4,
          }}
        >{'\u21B7'}</button>
        <span style={{ opacity: 0.5 }}>|</span>
        {/* Error / warning badge — click to toggle debug panel */}
        <button
          onClick={() => {
            // On phones the list of problems lies under the code.
            if (mobile && phoneTab === 'diagram') { setPhoneTab('code'); setDebugOpen(true); } else setDebugOpen(v => !v);
          }}
          style={{
            background: 'none', border: 'none', cursor: 'pointer', color: '#fff',
            display: 'flex', alignItems: 'center', gap: 6, padding: 0, fontSize: 12,
          }}
          title={tr('editor.toggle_problems_title')}
        >
          {diagnostics.filter(d => d.severity === 'error').length > 0 && (
            <span style={{ color: '#ffc0b0' }}>
              {'\u2715'} {diagnostics.filter(d => d.severity === 'error').length}
            </span>
          )}
          {diagnostics.filter(d => d.severity === 'warning').length > 0 && (
            <span style={{ color: '#ffe080' }}>
              {'\u26A0'} {diagnostics.filter(d => d.severity === 'warning').length}
            </span>
          )}
          {diagnostics.length === 0 && <span style={{ opacity: 0.7 }}>{'\u2713'} {tr('editor.status_no_problems')}</span>}
        </button>
        <span style={{ flex: 1 }} />
        <span>{tr('editor.status_lines_count', { count: (content.match(/\n/g) ?? []).length + 1 })}</span>
      </div>
    </div>
  );
}
