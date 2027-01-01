import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

/** Undo, Redo and reverting an AI change write the file: not while it is read-only (no element checked out, or shared to view). */
const h = vi.hoisted(() => ({ sent: [] as string[], locks: [] as object[], project: {} as object }));
let editor: { value: string; onRevertAiChange?: (id: string) => void };
vi.mock('react-i18next', () => { const t = (k: string) => k; return { useTranslation: () => ({ t }), initReactI18next: { type: '3rdParty', init: () => {} } }; });
vi.mock('../services/api-client.js', () => ({
  api: {
    projects: { get: async () => ({ id: 'p1', name: 'P', ...h.project }) },
    files: {
      get: async () => ({ id: 'f1', name: 'M.sysml', content: 'şimdiki', version: 'v1' }),
      list: async () => [],
      update: async (_p: string, _f: string, text: string) => { h.sent.push(text); return { version: 'v2' }; },
      partNumbers: async () => ({ applies: false, unchecked: null, issues: [] }),
    },
    elementLocks: { list: async () => h.locks },
  },
}));
vi.mock('../services/diagram-client.js', () => ({
  diagramClient: { connect: vi.fn(), disconnect: vi.fn(), onModel: () => () => {}, onError: () => () => {}, onClear: () => () => {}, sendText: vi.fn(), setContext: vi.fn() },
}));
vi.mock('../components/Editor/MonacoEditor.js', async () => {
  const React = await import('react');
  return { default: React.forwardRef((p: typeof editor, _ref: React.Ref<unknown>) => { editor = p; return <output data-testid="text">{p.value}</output>; }) };
});
vi.mock('../components/Diagram/DiagramViewer.js', () => ({ default: () => null }));
vi.mock('../components/Diagram/ElementPanel.js', () => ({ default: () => null }));
vi.mock('../components/AI/AiAssistant.js', () => ({ default: () => null }));
vi.mock('../components/Layout/Header.js', () => ({ default: () => null }));

import EditorPage from './EditorPage';
import { editorTextKey } from '../utils/editor-texts';
import { useAuthStore } from '../store/auth';

const keep = (kind: 'history' | 'redo' | 'ai-pre' | 'version', value: string) => sessionStorage.setItem(editorTextKey(kind, 'u1', 'f1'), value);
beforeEach(() => {
  Object.assign(h, { sent: [], locks: [], project: { projectType: 'STARTUP' } });
  useAuthStore.setState({ token: 't', user: { id: 'u1', email: 'u@x.com', name: 'U', role: 'editor' } as never });
  sessionStorage.clear();
  keep('version', 'v1'); keep('history', '["eski"]'); keep('redo', '["sonraki"]'); keep('ai-pre', 'YZ öncesi');
});
afterEach(cleanup);
const open = async () => {
  render(
    <MemoryRouter initialEntries={['/projects/p1/files/f1']}>
      <Routes><Route path="/projects/:projectId/files/:fileId" element={<EditorPage />} /></Routes>
    </MemoryRouter>,
  );
  await screen.findByText('şimdiki');
  await act(async () => {});
};
const tryAll = async () => {
  await act(async () => { fireEvent.click(screen.getByTitle('editor.undo_title')); });
  await act(async () => { fireEvent.click(screen.getByTitle('editor.redo_title')); });
  await act(async () => { editor.onRevertAiChange?.('all'); });
};

it.each([
  ['no element is checked out', { projectType: 'STARTUP' }],
  ['the project is shared to view only', { projectType: 'USER', shareRole: 'VIEWER' }],
])('nothing is written while %s', async (_name, project) => {
  h.project = project;
  await open();
  await tryAll();
  expect(h.sent).toEqual([]);
  expect(screen.getByTestId('text')).toHaveTextContent('şimdiki');
  expect(screen.getByTitle('editor.undo_title')).toBeDisabled();
});

it('they work with an element checked out', async () => {
  h.locks = [{ id: 'l', elementName: 'M', lockedBy: 'u1' }];
  await open();
  await tryAll();
  expect(h.sent[0]).toBe('eski');
  expect(h.sent.at(-1)).toBe('YZ öncesi');
});
