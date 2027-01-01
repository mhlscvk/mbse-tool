import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

/** On phones the code and the diagram are two tabs; changing tabs must not touch the text. */
type Code = { value: string; onChange: (text: string) => void; onShowOnly: (name: string) => void };
type Diagram = { onNodeSelect: (r: unknown) => void; onEdgeGoToCode: (kind: string, from?: string, to?: string) => void };
const h = vi.hoisted(() => ({ sent: [] as string[], reveal: vi.fn(), mounts: 0, model: null as unknown as (m: unknown, d: unknown[]) => void }));
let code: Code, diagram: Diagram;
vi.mock('react-i18next', () => { const t = (k: string) => k; return { useTranslation: () => ({ t }) }; });
vi.mock('../services/api-client.js', () => ({ api: {
  projects: { get: async () => ({ id: 'p1', name: 'P', projectType: 'USER' }) },
  files: { get: async (_p: string, f: string) => ({ id: f, name: 'a.sysml', content: 'part def Motor;', updatedAt: '' }), list: async () => [],
    update: async (_p: string, f: string, text: string) => { h.sent.push(text); return { id: f, name: 'a.sysml', content: text, updatedAt: '' }; },
    partNumbers: async () => ({ applies: false, unchecked: null, issues: [] }) },
  elementLocks: { list: async () => [] },
} }));
vi.mock('../services/diagram-client.js', () => ({ diagramClient: { connect: vi.fn(), disconnect: vi.fn(), onModel: (f: typeof h.model) => { h.model = f; return () => {}; }, onError: () => () => {}, onClear: () => () => {}, sendText: vi.fn(), setContext: vi.fn() } }));
vi.mock('../components/Editor/MonacoEditor.js', async () => {
  const React = await import('react');
  return { default: React.forwardRef((p: Code, ref: React.Ref<unknown>) => {
    code = p;
    React.useImperativeHandle(ref, () => ({ revealRange: h.reveal }));
    React.useEffect(() => { h.mounts++; }, []);
    return <output>{p.value}</output>;
  }) };
});
vi.mock('../components/Diagram/DiagramViewer.js', () => ({ default: (p: Diagram) => { diagram = p; return null; } }));
vi.mock('../components/Diagram/ElementPanel.js', () => ({ default: () => null }));
vi.mock('../components/AI/AiAssistant.js', () => ({ default: () => null }));
vi.mock('../components/Layout/Header.js', () => ({ default: () => null }));

import EditorPage from './EditorPage';

const phone = (yes: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: yes, addEventListener: () => {}, removeEventListener: () => {} }));
const settle = (run: () => void = () => {}) => act(async () => { run(); });
const open = async () => {
  render(<MemoryRouter initialEntries={['/projects/p1/files/f1']}><Routes><Route path="/projects/:projectId/files/:fileId" element={<EditorPage />} /></Routes></MemoryRouter>);
  await settle(); await settle();
};
const tab = (name: 'code' | 'diagram') => screen.getByRole('tab', { name: `editor.phone_tab_${name}` });
const shown = () => screen.getByRole('tabpanel').id; // a hidden panel has no role

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); h.sent.length = 0; h.mounts = 0; h.reveal.mockClear(); phone(true); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('the editor on phones', () => {
  it('shows the code or the diagram; the choice is remembered', async () => {
    await open();
    expect(shown()).toBe('editor-code');
    fireEvent.click(tab('diagram'));
    expect(shown()).toBe('editor-diagram');
    expect(tab('diagram')).toHaveAttribute('aria-selected', 'true');
    cleanup();
    await open();
    expect(shown()).toBe('editor-diagram');
  });

  it('the arrow keys change the tab and move the focus', async () => {
    await open();
    tab('code').focus();
    fireEvent.keyDown(tab('code'), { key: 'ArrowRight' });
    expect(shown()).toBe('editor-diagram');
    expect(document.activeElement).toBe(tab('diagram'));
  });

  it('text typed just before the change of tab is saved, and the editor stays the same one', async () => {
    vi.useFakeTimers();
    await open();
    await settle(() => code.onChange('part def Motor2;'));
    fireEvent.click(tab('diagram'));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(h.sent).toEqual(['part def Motor2;']);
    fireEvent.click(tab('code'));
    expect(screen.getByText('part def Motor2;')).toBeInTheDocument();
    expect(h.mounts).toBe(1);
  });

  it('a tap on an element keeps the diagram; "go to code" and the problems open the code', async () => {
    await open();
    fireEvent.click(tab('diagram'));
    const at = { line: 0, character: 0 };
    await settle(() => diagram.onNodeSelect({ start: at, end: at }));
    expect(h.reveal).toHaveBeenCalledTimes(1);
    expect(shown()).toBe('editor-diagram');
    await settle(() => diagram.onEdgeGoToCode('typereference', 'x', 'Motor'));
    expect(shown()).toBe('editor-code');
    fireEvent.click(tab('diagram'));
    fireEvent.click(screen.getByTitle('editor.toggle_problems_title'));
    expect(shown()).toBe('editor-code');
    expect(screen.getByText('editor.problems_panel')).toBeInTheDocument();
  });

  it('"show only this" in the code opens the diagram', async () => {
    await open();
    await settle(() => h.model({ children: [{ type: 'node', id: 'n', children: [{ type: 'label', id: 'n__label', text: 'Motor' }], data: {}, cssClasses: [] }] }, []));
    await settle(() => code.onShowOnly('Motor'));
    expect(shown()).toBe('editor-diagram');
  });

  it('wide screens have no tabs', async () => {
    phone(false);
    await open();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByTitle('editor.close_editor_title')).toBeInTheDocument();
  });
});
