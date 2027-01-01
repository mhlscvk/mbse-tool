import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

/** What opening a file asks the server for, and opening it again after a refusal. */
const get = vi.fn();
const context = vi.fn();
vi.mock('react-i18next', () => { const t = (k: string) => k; return { useTranslation: () => ({ t }), initReactI18next: { type: '3rdParty', init: () => {} } }; });
vi.mock('../services/api-client.js', () => {
  const file = (id: string) => ({ id, name: `${id}.sysml`, content: `package ${id} {}`, size: 10, updatedAt: '' });
  return {
    api: {
      projects: { get: async () => ({ id: 'p1', name: 'P', projectType: 'USER' }) },
      files: { get: (_p: string, f: string) => get(f), context: (...a: unknown[]) => context(...a), list: async () => [file('f1'), file('f2')], partNumbers: async () => ({ applies: false, unchecked: null, issues: [] }) },
      elementLocks: { list: async () => [{ id: 'l', elementName: 'Motor', lockedBy: 'u2', user: { name: 'Ada' } }] },
    },
  };
});
vi.mock('../services/diagram-client.js', () => ({
  diagramClient: { connect: vi.fn(), disconnect: vi.fn(), onModel: () => () => {}, onError: () => () => {}, onClear: () => () => {}, sendText: vi.fn(), setContext: vi.fn() },
}));
vi.mock('../components/Editor/MonacoEditor.js', async () => {
  const React = await import('react');
  return { default: React.forwardRef((p: { value: string }, _ref: React.Ref<unknown>) => <output data-testid="text">{p.value}</output>) };
});
vi.mock('../components/Diagram/DiagramViewer.js', () => ({ default: () => null }));
vi.mock('../components/Diagram/ElementPanel.js', () => ({ default: () => null }));
vi.mock('../components/AI/AiAssistant.js', () => ({ default: () => null }));
vi.mock('../components/Layout/Header.js', () => ({ default: (p: { titleExtra?: React.ReactNode }) => <>{p.titleExtra}</> }));

import EditorPage from './EditorPage';

import { diagramClient } from '../services/diagram-client';

beforeEach(() => {
  sessionStorage.clear();
  get.mockReset().mockImplementation(async (id: string) => ({ id, name: `${id}.sysml`, content: `package ${id} {}`, size: 10, updatedAt: '' }));
  context.mockReset().mockResolvedValue([{ name: 'f2.sysml', content: 'package f2 {}' }]);
});
afterEach(cleanup);
const open = () => render(
  <MemoryRouter initialEntries={['/projects/p1/files/f1']}>
    <Routes><Route path="/projects/:projectId/files/:fileId" element={<EditorPage />} /></Routes>
  </MemoryRouter>,
);

it('takes the other files for the diagram service in one request', async () => {
  open();
  await screen.findByText('package f1 {}');
  await waitFor(() => expect(diagramClient.setContext).toHaveBeenCalledWith([{ name: 'f2.sysml', content: 'package f2 {}' }]));
  expect(context.mock.calls).toEqual([['p1', 'f1']]);
  expect(get.mock.calls).toEqual([['f1']]);
});

it('a refused file can be opened again from the page', async () => {
  get.mockRejectedValueOnce(new Error('Çok fazla istek. Biraz bekleyin.'));
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Çok fazla istek');
  fireEvent.click(screen.getByRole('button', { name: 'project_address.retry' }));
  expect(await screen.findByText('package f1 {}')).toBeTruthy();
});
