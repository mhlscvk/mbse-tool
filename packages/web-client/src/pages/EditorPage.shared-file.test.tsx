import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

/** An enterprise file: written only with an element checked out, and changed by other people meanwhile. */
const server = vi.hoisted(() => ({
  file: { id: 'f1', name: 'M.sysml', content: '', updatedAt: '' },
  locks: [] as { id: string; elementName: string; lockedBy: string }[],
  sent: [] as string[],
  refuse: false,
  hold: null as null | ((f: unknown) => Promise<unknown>),
}));
let editor: { value: string; readOnly: boolean; onChange: (text: string) => void; onCheckOut: (name: string) => void };
let save: () => void;
let go: (to: string) => void;
vi.mock('react-i18next', () => { const t = (k: string) => k; return { useTranslation: () => ({ t }) }; });
vi.mock('../services/api-client.js', () => ({
  api: {
    projects: { get: async () => ({ id: 'p1', name: 'P', projectType: 'STARTUP' }) },
    files: {
      get: async () => { const f = { ...server.file }; return server.hold ? server.hold(f) : f; },
      list: async () => [],
      update: async (_p: string, _f: string, text: string) => {
        if (server.refuse) throw new Error('Failed to fetch');
        server.sent.push(text);
        server.file = { ...server.file, content: text, updatedAt: `own-${server.sent.length}` };
        return { ...server.file };
      },
      partNumbers: async () => ({ applies: false, unchecked: null, issues: [] }),
    },
    elementLocks: {
      list: async () => [...server.locks],
      checkOut: async (_p: string, _f: string, elementName: string) => { const l = { id: elementName, elementName, lockedBy: 'u1' }; server.locks.push(l); return l; },
    },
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
vi.mock('../components/Layout/Header.js', () => ({ default: (p: { onSave: () => void }) => { save = p.onSave; return null; } }));

import EditorPage from './EditorPage';
import { useAuthStore } from '../store/auth';

function Go() { go = useNavigate(); return null; }
const settle = (run: () => void = () => {}) => act(async () => { run(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const type = (text: string) => settle(() => editor.onChange(text));
const text = () => screen.getByTestId('text').textContent;
const someoneSaves = (content: string) => { server.file = { ...server.file, content, updatedAt: `other-${content}` }; };
const lock = () => server.locks.push({ id: 'l', elementName: 'Motor', lockedBy: 'u1' });

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  Object.assign(server, { file: { id: 'f1', name: 'M.sysml', content: 'ilk', updatedAt: 't0' }, locks: [], sent: [], refuse: false, hold: null });
  useAuthStore.setState({ token: 't', user: { id: 'u1', email: 'u@x.com', name: 'U', role: 'editor' } as never });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
const open = async () => {
  render(
    <MemoryRouter initialEntries={['/projects/p1/files/f1']}>
      <Routes>
        <Route path="/projects/:projectId/files/:fileId" element={<EditorPage />} />
        <Route path="*" element={null} />
      </Routes>
      <Go />
    </MemoryRouter>,
  );
  await settle();
};
/** Typed with the element checked out, not saved (the network is down), then the element is taken back. */
const unsavedWithoutLock = async () => {
  lock();
  await open();
  server.refuse = true;
  await type('benim');
  await wait(2000);
  server.locks = [];
  await wait(15_000); // the lock list is read again
  expect(editor.readOnly).toBe(true);
};

describe('EditorPage: a file others can change', () => {
  it('is read-only without a checked-out element: typing changes and sends nothing', async () => {
    await open();
    expect(editor.readOnly).toBe(true);
    await type('kilitsiz');
    await wait(2000);
    expect(text()).toBe('ilk');
    expect(server.sent).toEqual([]);
  });

  it("shows someone else's change when nothing of the user's is unsaved", async () => {
    await open();
    someoneSaves('onların');
    await wait(10_000);
    expect(text()).toBe('onların');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not take its own save for a change by someone else', async () => {
    lock();
    await open();
    await type('benim');
    await wait(2000);
    server.locks = [];
    await wait(15_000);
    const reads = vi.fn((f: unknown) => Promise.resolve(f));
    server.hold = reads;
    server.file.content = 'yalnız yeniden yüklenirse görünür';
    await wait(10_000);
    expect(reads).toHaveBeenCalled();
    expect(text()).toBe('benim');
  });

  it("keeps text that could not be saved, says that the file changed, and does not overwrite the other version", async () => {
    await unsavedWithoutLock();
    someoneSaves('onların');
    server.refuse = false;
    await wait(20_000);
    expect(text()).toBe('benim');
    expect(screen.getByRole('alert')).toHaveTextContent('editor.changed_by_other');
    expect(screen.queryByText('common.saved')).toBeNull();
    await settle(() => go('/projects'));
    expect(server.sent).toEqual([]);
  });

  it('after that only an explicit Save replaces the other version', async () => {
    await unsavedWithoutLock();
    someoneSaves('onların');
    server.refuse = false;
    await wait(20_000);
    await settle(() => editor.onCheckOut('Motor'));
    await type('benim, devam');
    await wait(5000);
    expect(server.sent).toEqual([]);
    await settle(() => save());
    expect(server.sent).toEqual(['benim, devam']);
    await type('benim, sonra');
    await wait(2000);
    expect(server.sent).toEqual(['benim, devam', 'benim, sonra']); // autosave is back
  });

  it('a save the server made although its answer was lost is not a change by someone else', async () => {
    await unsavedWithoutLock();
    someoneSaves('benim');
    await wait(10_000);
    expect(text()).toBe('benim');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('common.saved')).toBeTruthy();
  });

  it('an answer that was on its way when the element was checked out does not remove what was typed since', async () => {
    await open();
    let arrive!: () => void;
    someoneSaves('onların');
    server.hold = (f) => new Promise((r) => { arrive = () => r(f); });
    await wait(10_000);
    await settle(() => editor.onCheckOut('Motor'));
    await type('benim');
    await settle(() => arrive());
    expect(text()).toBe('benim');
    expect(screen.getByRole('alert')).toHaveTextContent('editor.changed_by_other');
  });

  it('nor does an answer read before its own save', async () => {
    await open();
    let arrive!: () => void;
    server.hold = (f) => new Promise((r) => { arrive = () => r(f); });
    await wait(10_000);
    await settle(() => editor.onCheckOut('Motor'));
    await type('benim');
    await wait(2000);
    expect(server.sent).toEqual(['benim']);
    await settle(() => arrive());
    expect(text()).toBe('benim');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
