import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { PartNumberReport } from '@systemodel/shared-types';

const update = vi.fn();
const partNumbers = vi.fn();
const reveal = vi.fn();
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: { number?: string }) => (o?.number ? `${k}:${o.number}` : k) }),
}));
vi.mock('../services/api-client.js', () => ({
  api: {
    projects: { get: async () => ({ id: 'p1', name: 'P', projectType: 'USER' }) },
    files: {
      get: async () => ({ id: 'f1', name: 'M.sysml', content: 'package M {}', updatedAt: '' }),
      list: async () => [],
      update: (...a: unknown[]) => update(...a),
      partNumbers: (...a: unknown[]) => partNumbers(...a),
    },
    elementLocks: { list: async () => [] },
  },
}));
vi.mock('../services/diagram-client.js', () => ({
  diagramClient: { connect: vi.fn(), disconnect: vi.fn(), onModel: () => () => {}, onError: () => () => {}, onClear: () => () => {}, sendText: vi.fn(), setContext: vi.fn() },
}));
vi.mock('../components/Editor/MonacoEditor.js', async () => {
  const React = await import('react');
  return {
    default: React.forwardRef((_p: unknown, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({ revealRange: reveal }));
      return null;
    }),
  };
});
vi.mock('../components/Diagram/DiagramViewer.js', () => ({ default: () => null }));
vi.mock('../components/Diagram/ElementPanel.js', () => ({ default: () => null }));
vi.mock('../components/AI/AiAssistant.js', () => ({ default: () => null }));
vi.mock('../components/Layout/Header.js', () => ({
  default: (p: { onSave: () => void; saving: boolean }) => <button onClick={p.onSave}>{p.saving ? 'saving' : 'save'}</button>,
}));

import EditorPage from './EditorPage';

const fine: PartNumberReport = { applies: true, unchecked: null, issues: [] };
const bad: PartNumberReport = {
  applies: true, unchecked: null,
  issues: [{ partNumber: 'PYD-111111', status: 'not_issued', line: 3, column: 40, endLine: 3, endColumn: 52 }],
};

async function open() {
  render(
    <MemoryRouter initialEntries={['/projects/p1/files/f1']}>
      <Routes><Route path="/projects/:projectId/files/:fileId" element={<EditorPage />} /></Routes>
    </MemoryRouter>,
  );
  await screen.findByText('save');
}
const save = () => act(async () => { fireEvent.click(screen.getByText('save')); });

beforeEach(() => { vi.resetAllMocks(); update.mockResolvedValue({ id: 'f1' }); partNumbers.mockResolvedValue(fine); });
afterEach(cleanup);

describe('EditorPage: part number warnings', () => {
  it('shows the warning after a save that went through, and jumps to the number', async () => {
    await open();
    expect(screen.queryByRole('status')).toBeNull();
    partNumbers.mockResolvedValue(bad);
    await save();
    expect(update).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByText(/part_number_not_issued:PYD-111111/));
    expect(reveal).toHaveBeenCalledWith(3, 40, 3, 52);
  });

  it.each(['unavailable', 'refused'] as const)('says the numbers were not checked (%s); the save is done', async (unchecked) => {
    partNumbers.mockResolvedValue({ applies: true, unchecked, issues: [] });
    await open();
    await save();
    expect(update).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(new RegExp(`part_number_unchecked_${unchecked}`))).toBeTruthy();
  });

  it('does not keep the save waiting for a check that never answers', async () => {
    await open();
    partNumbers.mockReturnValue(new Promise(() => {}));
    await save();
    expect(partNumbers).toHaveBeenCalledTimes(2);
    expect(screen.getByText('save')).toBeTruthy();
  });

  it('ignores an older answer that arrives late', async () => {
    let late!: (r: PartNumberReport) => void;
    partNumbers.mockReturnValueOnce(new Promise<PartNumberReport>((r) => { late = r; }));
    await open();
    await save();
    await act(async () => { late(bad); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows nothing and stops asking where the check does not apply', async () => {
    partNumbers.mockResolvedValue({ applies: false, unchecked: null, issues: [] });
    await open();
    await waitFor(() => expect(partNumbers).toHaveBeenCalledTimes(1));
    await save();
    expect(update).toHaveBeenCalledTimes(1);
    expect(partNumbers).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
