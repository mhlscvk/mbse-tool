import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

const calls = vi.fn();
let type: (text: string) => void;
let checkIn: (name: string) => void;
let go: (to: string) => void;
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('../services/api-client.js', () => ({
  api: {
    projects: { get: async () => ({ id: 'p1', name: 'P', projectType: 'USER' }) },
    files: {
      get: async () => ({ id: 'f1', name: 'M.sysml', content: 'package M {}', updatedAt: '' }),
      list: async () => [],
      update: async (...a: unknown[]) => { calls('save', ...a); return { id: 'f1' }; },
      partNumbers: async () => ({ applies: false, unchecked: null, issues: [] }),
    },
    elementLocks: { list: async () => [], checkIn: async (...a: unknown[]) => { calls('checkIn', ...a); } },
  },
}));
vi.mock('../services/diagram-client.js', () => ({
  diagramClient: { connect: vi.fn(), disconnect: vi.fn(), onModel: () => () => {}, onError: () => () => {}, onClear: () => () => {}, sendText: vi.fn(), setContext: vi.fn() },
}));
vi.mock('../components/Editor/MonacoEditor.js', async () => {
  const React = await import('react');
  return {
    default: React.forwardRef((p: { onChange: typeof type; onCheckIn: typeof checkIn }, _ref: React.Ref<unknown>) => {
      type = p.onChange;
      checkIn = p.onCheckIn;
      return null;
    }),
  };
});
vi.mock('../components/Diagram/DiagramViewer.js', () => ({ default: () => null }));
vi.mock('../components/Diagram/ElementPanel.js', () => ({ default: () => null }));
vi.mock('../components/AI/AiAssistant.js', () => ({ default: () => null }));
vi.mock('../components/Layout/Header.js', () => ({ default: () => null }));

import EditorPage from './EditorPage';
import { ConfirmDialogHost } from '../components/ConfirmDialog';

function Go() { go = useNavigate(); return null; }

beforeEach(async () => {
  calls.mockReset();
  render(
    <MemoryRouter initialEntries={['/projects/p1/files/f1']}>
      <Routes>
        <Route path="/projects/:projectId/files/:fileId" element={<EditorPage />} />
        <Route path="*" element={null} />
      </Routes>
      <Go />
      <ConfirmDialogHost />
    </MemoryRouter>,
  );
  await act(async () => {});
  await act(async () => { checkIn('Motor'); });
  expect(screen.getByRole('alertdialog')).toHaveTextContent('editor.confirm_save_and_check_in');
  expect(screen.getByText('common.ok')).toHaveFocus();
});
afterEach(cleanup);

describe('EditorPage: check in', () => {
  it('sends nothing before the answer, nor after "no"', async () => {
    expect(calls).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText('common.cancel')); });
    expect(calls).not.toHaveBeenCalled();
  });

  it('sends nothing when the file is left while the question is open', async () => {
    await act(async () => { go('/projects'); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls).not.toHaveBeenCalled();
  });

  it('"yes" saves the text as it is now, then checks in', async () => {
    await act(async () => { type('package M { part def Yeni; }'); });
    await act(async () => { fireEvent.click(screen.getByText('common.ok')); });
    expect(calls.mock.calls).toEqual([
      ['save', 'p1', 'f1', 'package M { part def Yeni; }', undefined],
      ['checkIn', 'p1', 'f1', 'Motor'],
    ]);
  });
});
