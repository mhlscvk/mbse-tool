import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useIsMobile } from '../hooks/useIsMobile.js';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Header from '../components/Layout/Header.js';
import { diagramClient } from '../services/diagram-client.js';
import MonacoEditor from '../components/Editor/MonacoEditor.js';
import type { MonacoEditorHandle } from '../components/Editor/MonacoEditor.js';
import DiagramViewer from '../components/Diagram/DiagramViewer.js';
import ViewPicker from '../components/Diagram/ViewPicker.js';
import ElementPanel from '../components/Diagram/ElementPanel.js';
import LegendPanel from '../components/Training/LegendPanel.js';
import TaskCard from '../components/Training/TaskCard.js';
import { TRAINING_TASKS as TRAINING_TASKS_EN, TOTAL_LEVELS, getTrainingTasks, getCompletedCode } from '../training/tasks.js';
import { useI18nStore } from '../store/i18n.js';
import type { SModelRoot, SNode, SEdge, ViewType } from '@systemodel/shared-types';
import type { ValidationResult } from '../training/tasks.js';
import { useTheme } from '../store/theme.js';

const TRAINING_URI = 'training://vehicle';
const STORAGE_KEY_INDEX = 'training:taskIndex';
const STORAGE_KEY_COMPLETED = 'training:completedTasks';
const STORAGE_KEY_CODES = 'training:taskCodes';

type SourceRange = { start: { line: number; character: number }; end: { line: number; character: number } };

// ─── Persistence helpers ──────────────────────────────────────────────────────

function loadProgress(): {
  taskIndex: number;
  completedTasks: Set<number>;
  taskCodes: Record<number, string>;
} {
  try {
    const idx = parseInt(localStorage.getItem(STORAGE_KEY_INDEX) || '0', 10);
    const taskIndex = Number.isNaN(idx) ? 0 : Math.min(idx, TRAINING_TASKS_EN.length - 1);

    const completedRaw = localStorage.getItem(STORAGE_KEY_COMPLETED);
    const completedArr: number[] = completedRaw ? JSON.parse(completedRaw) : [];
    const completedTasks = new Set(completedArr);

    const codesRaw = localStorage.getItem(STORAGE_KEY_CODES);
    const taskCodes: Record<number, string> = codesRaw ? JSON.parse(codesRaw) : {};

    return { taskIndex, completedTasks, taskCodes };
  } catch {
    return { taskIndex: 0, completedTasks: new Set(), taskCodes: {} };
  }
}

function saveTaskIndex(index: number) {
  localStorage.setItem(STORAGE_KEY_INDEX, String(index));
}

function saveCompletedTasks(completed: Set<number>) {
  localStorage.setItem(STORAGE_KEY_COMPLETED, JSON.stringify([...completed]));
}

function saveTaskCodes(codes: Record<number, string>) {
  localStorage.setItem(STORAGE_KEY_CODES, JSON.stringify(codes));
}

// ─── Completion screen ────────────────────────────────────────────────────────

function CompletionScreen({ onRestart, onReview }: { onRestart: () => void; onReview: () => void }) {
  const navigate = useNavigate();
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <div style={{
      height: '100vh', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      background: t.bg, gap: 20,
    }}>
      <div style={{ fontSize: 52 }}>🎉</div>
      <div style={{ fontSize: 26, fontWeight: 700, color: t.success }}>
        {tr('training.complete_title')}
      </div>
      <div style={{
        fontSize: 14, color: t.textSecondary, maxWidth: 480,
        textAlign: 'center', lineHeight: 1.7,
      }}>
        {tr('training.complete_description')}
      </div>
      <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
        <button
          onClick={onReview}
          style={{
            background: t.btnBg, border: `1px solid ${t.btnBorder}`,
            borderRadius: 4, color: t.text,
            padding: '10px 20px', cursor: 'pointer', fontSize: 13,
          }}
          onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = t.btnBgHover; }}
          onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = t.btnBg; }}
        >
          {tr('training.review_tasks')}
        </button>
        <button
          onClick={onRestart}
          style={{
            background: t.btnBg, border: `1px solid ${t.btnBorder}`,
            borderRadius: 4, color: t.text,
            padding: '10px 20px', cursor: 'pointer', fontSize: 13,
          }}
          onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = t.btnBgHover; }}
          onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = t.btnBg; }}
        >
          {tr('training.start_over')}
        </button>
        <button
          onClick={() => navigate('/projects')}
          style={{
            background: t.accent, border: 'none', borderRadius: 4,
            color: '#fff', padding: '10px 22px',
            cursor: 'pointer', fontSize: 13, fontWeight: 600,
          }}
          onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = t.accentHover; }}
          onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = t.accent; }}
        >
          {tr('training.go_to_projects')} →
        </button>
      </div>
    </div>
  );
}

// ─── Main training page ───────────────────────────────────────────────────────

export default function TrainingPage() {
  const navigate = useNavigate();
  const monacoRef = useRef<MonacoEditorHandle>(null);
  const t = useTheme();
  const { t: tr } = useTranslation();
  const mobile = useIsMobile();
  const language = useI18nStore((s) => s.language);
  const TRAINING_TASKS = useMemo(() => getTrainingTasks(language), [language]);

  // Load saved progress on mount
  const saved = useRef(loadProgress());

  const [taskIndex, setTaskIndex] = useState(saved.current.taskIndex);
  const [completedTasks, setCompletedTasks] = useState<Set<number>>(saved.current.completedTasks);
  const [taskCodes, setTaskCodes] = useState<Record<number, string>>(saved.current.taskCodes);

  const initialTask = TRAINING_TASKS[saved.current.taskIndex];
  const initialCode = saved.current.taskCodes[saved.current.taskIndex] ?? initialTask.starterCode;

  const [code, setCode] = useState(initialCode);
  const [diagram, setDiagram] = useState<SModelRoot | null>(null);
  const [lastResult, setLastResult] = useState<ValidationResult | null>(null);
  const [completed, setCompleted] = useState(false);
  const [viewMode, setViewMode] = useState<'nested' | 'tree'>('nested');

  // Visibility toggles for ElementPanel
  const [hiddenNodeIds, setHiddenNodeIds] = useState<Set<string>>(new Set());
  const [hiddenEdgeIds, setHiddenEdgeIds] = useState<Set<string>>(new Set());

  // Cross-selection between diagram and element panel
  const [diagramSelectedNodeId, setDiagramSelectedNodeId] = useState<string | null>(null);
  const [diagramSelectedEdgeId, setDiagramSelectedEdgeId] = useState<string | null>(null);

  // Reset diagram selection when switching training task — the new task's model has
  // different node/edge ids (Bug-RENDER-01, Defect #3; mirrors EditorPage).
  useEffect(() => {
    setDiagramSelectedNodeId(null);
    setDiagramSelectedEdgeId(null);
    setSolutionOpen(false);
    setViewType('general');
  }, [taskIndex]);

  // Left sidebar tab: legend vs elements
  const [solutionOpen, setSolutionOpen] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const [notationOpen, setNotationOpen] = useState(false);
  const [viewType, setViewType] = useState<ViewType>('general');
  const [leftTab, setLeftTab] = useState<'task' | 'elements'>('task');

  const task = TRAINING_TASKS[Math.min(taskIndex, TRAINING_TASKS.length - 1)];
  const currentLevel = task.level;
  const isLast = taskIndex + 1 >= TRAINING_TASKS.length;
  /** Only in a lesson about views can the diagram be changed to another one. */
  const aboutViews = /view/.test(task.concept);

  // Extract nodes and edges from diagram model
  const allNodes = useMemo(
    () => diagram?.children.filter((c): c is SNode => c.type === 'node') ?? [],
    [diagram],
  );
  const allEdges = useMemo(
    () => diagram?.children.filter((c): c is SEdge => c.type === 'edge') ?? [],
    [diagram],
  );

  // ── Persist progress ────────────────────────────────────────────────────────
  useEffect(() => {
    saveTaskIndex(taskIndex);
  }, [taskIndex]);

  useEffect(() => {
    saveCompletedTasks(completedTasks);
  }, [completedTasks]);

  useEffect(() => {
    saveTaskCodes(taskCodes);
  }, [taskCodes]);

  // ── Diagram service connection ──────────────────────────────────────────────
  useEffect(() => {
    diagramClient.connect();
    const unsub = diagramClient.onModel((model) => setDiagram(model));
    const unsubClear = diagramClient.onClear(() => setDiagram(null));
    diagramClient.sendText(TRAINING_URI, initialCode);
    return () => {
      unsub();
      unsubClear();
      diagramClient.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Navigate to source range in editor ──────────────────────────────────────
  const revealRange = useCallback((range: SourceRange) => {
    monacoRef.current?.revealRange(
      range.start.line + 1, range.start.character + 1,
      range.end.line + 1, range.end.character + 1,
    );
  }, []);

  // ── Element/edge visibility toggles ─────────────────────────────────────────
  const handleToggleNode = useCallback((id: string) => {
    setHiddenNodeIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const handleToggleGroup = useCallback((ids: string[], visible: boolean) => {
    setHiddenNodeIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        visible ? next.delete(id) : next.add(id);
      }
      return next;
    });
  }, []);

  const handleToggleAll = useCallback((visible: boolean) => {
    if (visible) {
      setHiddenNodeIds(new Set());
    } else {
      setHiddenNodeIds(new Set(allNodes.map((n) => n.id)));
    }
  }, [allNodes]);

  const handleToggleEdge = useCallback((id: string) => {
    setHiddenEdgeIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const handleToggleEdgeGroup = useCallback((ids: string[], visible: boolean) => {
    setHiddenEdgeIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        visible ? next.delete(id) : next.add(id);
      }
      return next;
    });
  }, []);

  // Hide-only handlers for context menu (always hide, never toggle back)
  const handleHideNode = useCallback((id: string) => {
    setHiddenNodeIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const handleHideEdge = useCallback((id: string) => {
    setHiddenEdgeIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  // ── Navigate to a task (shared logic) ─────────────────────────────────────
  const goToTask = useCallback((newIndex: number) => {
    // Save current code before leaving
    setTaskCodes((prev) => {
      const next = { ...prev, [taskIndex]: code };
      saveTaskCodes(next);
      return next;
    });

    setTaskIndex(newIndex);

    // Restore saved code or use starter code
    setTaskCodes((prev) => {
      const restored = prev[newIndex] ?? TRAINING_TASKS[newIndex].starterCode;
      setCode(restored);
      diagramClient.sendText(TRAINING_URI, restored);
      return prev;
    });

    setLastResult(null);
  }, [taskIndex, code]);

  // ── Editor change ───────────────────────────────────────────────────────────
  const handleCodeChange = useCallback((value: string) => {
    setCode(value);
    diagramClient.sendText(TRAINING_URI, value, viewType);
    setLastResult(null);
    setTaskCodes((prev) => {
      const next = { ...prev, [taskIndex]: value };
      return next;
    });
  }, [taskIndex, viewType]);

  // ── Validate ────────────────────────────────────────────────────────────────
  const handleValidate = useCallback(() => {
    const result = task.validate(code);
    setLastResult(result);
    if (result.passed) {
      setCompletedTasks((prev) => {
        const next = new Set(prev);
        next.add(taskIndex);
        return next;
      });
    }
  }, [task, code, taskIndex]);

  // ── Next task ───────────────────────────────────────────────────────────────
  const handleNext = useCallback(() => {
    if (taskIndex + 1 >= TRAINING_TASKS.length) {
      diagramClient.sendText(TRAINING_URI, getCompletedCode(language));
      setCompleted(true);
    } else {
      goToTask(taskIndex + 1);
    }
  }, [taskIndex, goToTask]);

  // ── Previous task ─────────────────────────────────────────────────────────
  const handlePrev = useCallback(() => {
    if (taskIndex > 0) {
      goToTask(taskIndex - 1);
    }
  }, [taskIndex, goToTask]);

  // ── Restart ─────────────────────────────────────────────────────────────────
  const handleRestart = useCallback(() => {
    setTaskIndex(0);
    setCompleted(false);
    setCompletedTasks(new Set());
    setTaskCodes({});
    const starter = TRAINING_TASKS[0].starterCode;
    setCode(starter);
    setLastResult(null);
    diagramClient.sendText(TRAINING_URI, starter);
    localStorage.removeItem(STORAGE_KEY_INDEX);
    localStorage.removeItem(STORAGE_KEY_COMPLETED);
    localStorage.removeItem(STORAGE_KEY_CODES);
  }, []);

  // ── Review (go back to last task from completion screen) ──────────────────
  const handleReview = useCallback(() => {
    setCompleted(false);
    goToTask(TRAINING_TASKS.length - 1);
  }, [goToTask]);

  if (completed) {
    return <CompletionScreen onRestart={handleRestart} onReview={handleReview} />;
  }

  // ── Level progress dots ─────────────────────────────────────────────────────
  const levelDots = Array.from({ length: TOTAL_LEVELS }, (_, i) => {
    const lvl = i + 1;
    return {
      lvl,
      state: lvl < currentLevel ? 'done' : lvl === currentLevel ? 'active' : 'future',
    };
  });

  const bar: React.CSSProperties = { minHeight: 30, boxSizing: 'border-box', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '3px 12px', background: t.bgTertiary, borderBottom: `1px solid ${t.borderLight}`, color: t.textSecondary, fontSize: 12 };

  const highestUnlocked = Math.max(
    taskIndex,
    ...Array.from(completedTasks).map((i) => i + 1),
  );

  return (
    <div style={{
      height: '100vh', display: 'flex', flexDirection: 'column',
      background: t.bg, overflow: 'hidden',
    }}>

      {mobile && (
        <div role="note" style={{ padding: '8px 12px', fontSize: 13, background: t.accentBg, borderBottom: `1px solid ${t.border}`, color: t.text }}>
          {tr('training.use_computer')}
        </div>
      )}

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <Header
        title={`${tr('training.mode')} — ${task.levelName}`}
        titleExtra={mobile ? undefined : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginLeft: 4 }}>
              {levelDots.map(({ lvl, state }) => (
                <div
                  key={lvl}
                  title={tr('training.level_label', { level: lvl })}
                  style={{
                    width: state === 'active' ? 11 : 7,
                    height: state === 'active' ? 11 : 7,
                    borderRadius: '50%',
                    background:
                      state === 'done' ? t.success
                      : state === 'active' ? t.info
                      : t.btnBg,
                    border: state === 'active' ? `2px solid ${t.accent}` : `1px solid ${t.border}`,
                    transition: 'all 0.2s',
                  }}
                />
              ))}
            </div>
            <span style={{ fontSize: 11, color: t.textDim }}>
              {currentLevel} / {TOTAL_LEVELS}
            </span>

            <span style={{ fontSize: 11, color: t.success }}>
              {tr('training.progress_count', { completed: completedTasks.size, total: TRAINING_TASKS.length })}
            </span>
          </>
        )}
      />

      {/* ── Body ───────────────────────────────────────────────────────────── */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0, ...(mobile ? { flexDirection: 'column', overflowY: 'auto' } : {}) }}>

        {/* ── Left sidebar: Task/Legend + Elements/Relations ────────────────── */}
        <div style={{
          width: mobile ? '100%' : 300, flexShrink: 0,
          display: 'flex', flexDirection: 'column',
          borderRight: `1px solid ${t.border}`, overflow: 'hidden',
        }}>
          {/* Sidebar tab bar */}
          <div style={{ display: 'flex', borderBottom: `1px solid ${t.border}`, flexShrink: 0 }}>
            {([
              { key: 'task' as const, label: tr('training.tab_task') },
              { key: 'elements' as const, label: tr('training.tab_elements', { count: allNodes.length }) },
            ]).map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setLeftTab(key)}
                style={{
                  flex: 1, background: leftTab === key ? t.bg : t.bgSecondary,
                  border: 'none',
                  borderBottom: leftTab === key ? `2px solid ${t.statusBar}` : '2px solid transparent',
                  color: leftTab === key ? t.text : t.textSecondary, cursor: 'pointer',
                  fontSize: 11, padding: '5px 4px', fontWeight: leftTab === key ? 600 : 400,
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Task tab: Legend (top) + TaskCard (bottom) */}
          {leftTab === 'task' && (
            <>
              <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
                <TaskCard
                  task={task}
                  taskIndex={taskIndex}
                  totalTasks={TRAINING_TASKS.length}
                  solutionOpen={solutionOpen}
                  onToggleSolution={() => setSolutionOpen((v) => !v)}
                  onNext={handleNext}
                  onPrev={handlePrev}
                  isCompleted={completedTasks.has(taskIndex)}
                  canGoNext={taskIndex + 1 <= highestUnlocked || completedTasks.has(taskIndex)}
                  canGoPrev={taskIndex > 0}
                />
              </div>
              <button type="button" aria-expanded={notationOpen} onClick={() => setNotationOpen((v) => !v)}
                style={{ flexShrink: 0, padding: mobile ? '12px' : '8px 12px', border: 'none', borderTop: `1px solid ${t.border}`, background: t.bgSecondary, color: t.textSecondary, fontSize: 12, fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
                <span aria-hidden="true" style={{ fontSize: 9 }}>{notationOpen ? '\u25BC' : '\u25B6'}</span> {tr('training_ui.notation_reference')}
              </button>
              {notationOpen && <div style={{ flex: '0 0 40%', minHeight: 0, overflow: 'hidden', ...(mobile ? { flexBasis: 240 } : {}) }}><LegendPanel currentLevel={currentLevel} /></div>}
            </>
          )}

          {/* Elements tab: ElementPanel with Elements + Relations */}
          {leftTab === 'elements' && (
            <div style={{
              flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex',
            }}>
              {/* Override ElementPanel's fixed width to fill sidebar */}
              <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}
                className="training-element-panel"
              >
                <ElementPanel
                  nodes={allNodes}
                  edges={allEdges}
                  hiddenNodeIds={hiddenNodeIds}
                  hiddenEdgeIds={hiddenEdgeIds}
                  onToggleNode={handleToggleNode}
                  onToggleGroup={handleToggleGroup}
                  onToggleAll={handleToggleAll}
                  onToggleEdge={handleToggleEdge}
                  onToggleEdgeGroup={handleToggleEdgeGroup}
                  fillWidth
                  onNodeClick={(node) => {
                    const range = node.data?.range as SourceRange | undefined;
                    if (range) revealRange(range);
                  }}
                  onEdgeClick={(edge) => {
                    const range = edge.data?.range as SourceRange | undefined;
                    if (range) {
                      revealRange(range);
                      return;
                    }
                    // Fallback: navigate to source node
                    const src = allNodes.find((n) => n.id === edge.sourceId);
                    const srcRange = src?.data?.range as SourceRange | undefined;
                    if (srcRange) revealRange(srcRange);
                  }}
                  viewStorageKey="training"
                  onRestoreView={(nodes, edges) => { setHiddenNodeIds(nodes); setHiddenEdgeIds(edges); }}
                  diagramSelectedNodeId={diagramSelectedNodeId}
                  diagramSelectedEdgeId={diagramSelectedEdgeId}
                />
              </div>
            </div>
          )}
        </div>

        {/* ── Centre: the editor; the solution under it, when asked for ─────── */}
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, ...(mobile ? { height: solutionOpen ? 480 : 280, flexShrink: 0 } : { flex: '0 1 38%' }) }}>
          <div style={bar}>{tr('training.editor_label')}</div>
          <div style={{ flex: 1, minHeight: 0 }}>
            <MonacoEditor ref={monacoRef} value={code} onChange={handleCodeChange} />
          </div>
          {solutionOpen && (
            <section aria-label={tr('training.solution_label')} style={{ flex: '0 0 45%', minHeight: 0, display: 'flex', flexDirection: 'column', borderTop: `1px solid ${t.border}` }}>
              <div style={bar}>
                <span style={{ flex: 1 }}>{tr('training.solution_label')}</span>
                <button type="button" onClick={() => setSolutionOpen(false)} style={{ background: 'none', border: 'none', color: t.info, fontSize: 12, cursor: 'pointer', padding: 0 }}>{tr('training_ui.btn_hide_solution')}</button>
              </div>
              <div style={{ flex: 1, minHeight: 0 }}>
                <MonacoEditor value={task.targetCode} onChange={() => {/* read-only */}} readOnly />
              </div>
            </section>
          )}
        </div>

        {/* ── Right: what the code draws ───────────────────────────────────── */}
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, borderLeft: `1px solid ${t.border}`, ...(mobile ? { height: 360, flexShrink: 0 } : { flex: 1 }) }}>
          <div style={bar}>
            {aboutViews
              ? <ViewPicker value={viewType} onChange={(view) => { setViewType(view); diagramClient.sendText(TRAINING_URI, code, view); }} />
              : tr('training.diagram_label')}
          </div>
          <div style={{ flex: 1, minHeight: 0 }}>
            <DiagramViewer
              // Bug-RENDER-01 W2: remount on task switch to clear reconciliation-leftover nodes.
              key={`${taskIndex}:${viewType}`}
              viewType={viewType}
              showLegend={showLegend}
              onToggleLegend={() => setShowLegend((v) => !v)}
              model={diagram}
              hiddenNodeIds={hiddenNodeIds}
              hiddenEdgeIds={hiddenEdgeIds}
              storageKey="training"
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              onNodeSelect={revealRange}
              onEdgeSelect={revealRange}
              onHideNode={handleHideNode}
              onHideEdge={handleHideEdge}
              onHideNodes={(ids) => setHiddenNodeIds((prev) => { const n = new Set(prev); ids.forEach(id => n.add(id)); return n; })}
              onHideEdges={(ids) => setHiddenEdgeIds((prev) => { const n = new Set(prev); ids.forEach(id => n.add(id)); return n; })}
              selectedNodeId={diagramSelectedNodeId}
              selectedEdgeId={diagramSelectedEdgeId}
              onSelectedNodeChange={setDiagramSelectedNodeId}
              onSelectedEdgeChange={setDiagramSelectedEdgeId}
            />
          </div>
        </div>
      </div>

      {/* ── Feedback bar ───────────────────────────────────────────────────── */}
      <div style={{
        minHeight: 48, flexShrink: 0,
        display: 'flex', alignItems: 'center', padding: mobile ? '8px 64px 8px 12px' : '6px 72px 6px 16px', gap: 12,
        borderTop: '1px solid',
        background: lastResult
          ? lastResult.severity === 'success' ? '#e8f8f0'
          : lastResult.severity === 'hint'    ? '#f8f5e0'
          : '#f8e8e8'
          : t.bgSecondary,
        borderColor: lastResult
          ? lastResult.severity === 'success' ? '#60b060'
          : lastResult.severity === 'hint'    ? '#b0a040'
          : '#e07070'
          : t.border,
        transition: 'background 0.25s, border-color 0.25s',
      }}>
        <button
          type="button" onClick={lastResult?.passed ? handleNext : handleValidate}
          style={{ flexShrink: 0, background: lastResult?.passed ? '#0a6e37' : t.accent, color: '#fff', border: 'none', borderRadius: 4, fontSize: 13, fontWeight: 600, padding: '9px 16px', cursor: 'pointer' }}
        >{tr(!lastResult?.passed ? 'training_ui.btn_check_answer' : isLast ? 'training_ui.btn_complete_training' : 'training_ui.btn_next_task')}</button>
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {lastResult ? (
          <>
            <span style={{ fontSize: 13, flexShrink: 0 }}>
              {lastResult.severity === 'success' ? '✓'
               : lastResult.severity === 'hint'   ? '💡'
               : '✕'}
            </span>
            <span style={{
              fontSize: 12,
              color: lastResult.severity === 'success' ? t.success
                   : lastResult.severity === 'hint'    ? t.warning
                   : t.error,
            }}>
              {lastResult.message}
            </span>
          </>
        ) : (
          <span style={{ fontSize: 12, color: t.textDim }}>
            {tr('training.feedback_hint')}
          </span>
        )}
        </div>
      </div>
    </div>
  );
}
