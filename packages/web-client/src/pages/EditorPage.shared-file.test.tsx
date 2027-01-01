import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

/** An enterprise file: written only with an element checked out, and changed by other people meanwhile. */
const server = vi.hoisted(() => ({
  file: { id: 'f1', name: 'M.sysml', content: '', version: '' },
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
      update: async (_p: string, _f: string, text: string, base?: string) => {
        if (server.refuse) throw new Error('Failed to fetch');
        if (base !== server.file.version) throw Object.assign(new Error('Conflict'), { currentVersion: server.file.version });
        server.sent.push(text);
        server.file = { ...server.file, content: text, version: `own-${server.sent.length}` };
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
vi.mock('../components/Layout/Header.js', () => ({ default: (p: { onSave: () => void; status?: React.ReactNode }) => { save = p.onSave; return <>{p.status}</>; } }));

import EditorPage from './EditorPage';
import { ConfirmDialogHost } from '../components/ConfirmDialog';
import { useAuthStore } from '../store/auth';

function Go() { go = useNavigate(); return null; }
const settle = (run: () => void = () => {}) => act(async () => { run(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const type = (text: string) => settle(() => editor.onChange(text));
const text = () => screen.getByTestId('text').textContent;
const someoneSaves = (content: string) => { server.file = { ...server.file, content, version: `other-${content}` }; };
const choose = async (option: string) => {
  await settle(() => fireEvent.click(screen.getByLabelText(option)));
  await settle(() => fireEvent.click(screen.getByRole('button', { name: 'common.ok' })));
};
const lock = () => server.locks.push({ id: 'l', elementName: 'Motor', lockedBy: 'u1' });

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  Object.assign(server, { file: { id: 'f1', name: 'M.sysml', content: 'ilk', version: 't0' }, locks: [], sent: [], refuse: false, hold: null });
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
      <ConfirmDialogHost />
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
    expect(server.sent).toEqual([]);
    await choose('editor.choose_mine');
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

  describe('changed by someone else while the user has an element checked out', () => {
    const editing = async () => {
      lock();
      await open();
      someoneSaves('onların');
      await type('benim');
      await wait(2000);
    };

    it('is not written over: the text stays, with a notice, and nothing more is sent', async () => {
      await editing();
      await type('benim, devam');
      await wait(5000);
      expect(server.sent).toEqual([]);
      expect(server.file.content).toBe('onların');
      expect(text()).toBe('benim, devam');
      expect(screen.getByRole('alert')).toHaveTextContent('editor.changed_by_other');
      expect(screen.getByText('editor.save_failed')).toBeTruthy();
    });

    it("the user can write their own version, and is asked again when the file changed once more", async () => {
      await editing();
      await settle(() => save());
      someoneSaves('üçüncü');
      await choose('editor.choose_mine');
      expect(server.sent).toEqual([]);
      await settle(() => save());
      await choose('editor.choose_mine');
      expect(server.sent).toEqual(['benim']);
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it("the user can take the other version, and Undo does not bring back text from before it", async () => {
      lock();
      await open();
      await type('bir');
      await wait(2000);
      expect(screen.getByTitle('editor.undo_title')).toBeEnabled();
      someoneSaves('onların');
      await type('iki');
      await wait(2000);
      await settle(() => save());
      await choose('editor.choose_theirs');
      expect(text()).toBe('onların');
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('common.saved')).toBeTruthy();
      expect(screen.getByTitle('editor.undo_title')).toBeDisabled();
      await type('onların ve benim');
      await wait(2000);
      expect(server.sent).toEqual(['bir', 'onların ve benim']);
    });

    it('a cancelled question changes nothing; text left behind is offered again as written on another version', async () => {
      await editing();
      await settle(() => save());
      await settle(() => fireEvent.click(screen.getByRole('button', { name: 'common.cancel' })));
      expect(text()).toBe('benim');
      await settle(() => go('/projects'));
      expect(server.sent).toEqual([]);
      await settle(() => go('/projects/p1/files/f1'));
      expect(screen.getByRole('dialog')).toHaveTextContent('editor.draft_found_changed');
      await choose('editor.draft_restore');
      await settle(() => save());
      expect(screen.getByRole('dialog')).toHaveTextContent('editor.choose_version');
      expect(server.sent).toEqual([]);
    });
  });

  it('the undo history of an older version is dropped when the file is opened again', async () => {
    lock();
    await open();
    await type('bir');
    await wait(2000);
    await settle(() => go('/projects'));
    await settle(() => go('/projects/p1/files/f1'));
    expect(screen.getByTitle('editor.undo_title')).toBeEnabled();
    await settle(() => go('/projects'));
    someoneSaves('onların');
    await settle(() => go('/projects/p1/files/f1'));
    expect(screen.getByTitle('editor.undo_title')).toBeDisabled();
  });

  it('shows the change also with an element checked out, so the next save is not refused', async () => {
    lock();
    await open();
    someoneSaves('onların');
    await wait(10_000);
    expect(text()).toBe('onların');
    expect(editor.readOnly).toBe(false);
    await type('onların ve benim');
    await wait(2000);
    expect(server.sent).toEqual(['onların ve benim']);
  });

  it('does not touch the screen while text waits for its save', async () => {
    lock();
    await open();
    await wait(9_500);
    someoneSaves('onların');
    await type('benim'); // the poll comes before the autosave
    await wait(1_000);
    expect(text()).toBe('benim');
    expect(screen.getByRole('alert')).toHaveTextContent('editor.changed_by_other');
    await wait(5_000);
    expect(server.sent).toEqual([]);
  });
});
