import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

/** The file switcher and the bar of other people's locks, without a mouse: native buttons answer Enter and Space. */
vi.mock('react-i18next', () => { const t = (k: string) => k; return { useTranslation: () => ({ t }), initReactI18next: { type: '3rdParty', init: () => {} } }; });
vi.mock('../services/api-client.js', () => {
  const file = (id: string) => ({ id, name: `${id}.sysml`, content: `package ${id} {}`, size: 10, updatedAt: '' });
  return {
    api: {
      projects: { get: async () => ({ id: 'p1', name: 'P', projectType: 'USER' }) },
      files: { get: async (_p: string, f: string) => file(f), list: async () => [file('f1'), file('f2')], partNumbers: async () => ({ applies: false, unchecked: null, issues: [] }) },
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

beforeEach(() => {
  sessionStorage.clear();
  render(
    <MemoryRouter initialEntries={['/projects/p1/files/f1']}>
      <Routes><Route path="/projects/:projectId/files/:fileId" element={<EditorPage />} /></Routes>
    </MemoryRouter>,
  );
});
afterEach(cleanup);

it('opens another file from the switcher', async () => {
  const opener = await screen.findByRole('button', { name: 'editor.switch_file_title' });
  fireEvent.click(opener);
  expect(opener).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: /f1\.sysml/ })).toHaveAttribute('aria-current', 'page');
  fireEvent.click(screen.getByRole('button', { name: /f2\.sysml/ }));
  expect(await screen.findByText('package f2 {}')).toBeTruthy();
});

it('Escape closes the switcher and gives the focus back; leaving it closes it too', async () => {
  const opener = await screen.findByRole('button', { name: 'editor.switch_file_title' });
  fireEvent.click(opener);
  const other = screen.getByRole('button', { name: /f2\.sysml/ });
  other.focus();
  fireEvent.keyDown(other, { key: 'Escape' });
  expect(screen.queryByRole('button', { name: /f2\.sysml/ })).toBeNull();
  expect(document.activeElement).toBe(opener);
  fireEvent.click(opener);
  act(() => screen.getByRole('button', { name: /editor\.locked_by_others_count/ }).focus());
  expect(opener).toHaveAttribute('aria-expanded', 'false');
});

it('opens the bar of locks held by others', async () => {
  const bar = await screen.findByRole('button', { name: /editor\.locked_by_others_count/ });
  expect(bar).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(bar);
  expect(bar).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: 'editor.request_btn' })).toBeTruthy();
});
