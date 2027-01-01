import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

/** What the user typed must reach the server, in order, and only into the file it was typed in. */
type Held = { file: string; text: string; done: () => void; fail: (e: Error) => void };
const h = vi.hoisted(() => ({
  update: null as unknown as (...a: string[]) => Promise<unknown>,
  get: null as unknown as (p: string, f: string) => Promise<unknown>,
  checkOut: null as unknown as () => Promise<unknown>,
}));
let editor: { value: string; onChange: (text: string) => void; onCheckOut: (name: string) => void } | null;
let save: () => void;
let go: (to: string) => void;
vi.mock('react-i18next', () => {
  const t = (k: string) => k;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../services/api-client.js', () => ({
  api: {
    projects: { get: async () => ({ id: 'p1', name: 'P', projectType: 'USER' }) },
    files: {
      get: (p: string, f: string) => h.get(p, f),
      list: async () => [],
      update: (...a: string[]) => h.update(...a),
      partNumbers: async () => ({ applies: false, unchecked: null, issues: [] }),
    },
    elementLocks: { list: async () => [], checkOut: () => h.checkOut() },
  },
}));
vi.mock('../services/diagram-client.js', () => ({
  diagramClient: { connect: vi.fn(), disconnect: vi.fn(), onModel: () => () => {}, onError: () => () => {}, onClear: () => () => {}, sendText: vi.fn(), setContext: vi.fn() },
}));
vi.mock('../components/Editor/MonacoEditor.js', async () => {
  const React = await import('react');
  return {
    default: React.forwardRef((p: NonNullable<typeof editor>, _ref: React.Ref<unknown>) => {
      editor = p;
      React.useEffect(() => () => { editor = null; }, []);
      return <output data-testid="text">{p.value}</output>;
    }),
  };
});
vi.mock('../components/Diagram/DiagramViewer.js', () => ({ default: () => null }));
vi.mock('../components/Diagram/ElementPanel.js', () => ({ default: () => null }));
vi.mock('../components/AI/AiAssistant.js', () => ({ default: () => null }));
vi.mock('../components/Layout/Header.js', () => ({ default: (p: { onSave: () => void; status?: React.ReactNode }) => { save = p.onSave; return <>{p.status}</>; } }));

import EditorPage from './EditorPage';

function Go() { go = useNavigate(); return null; }
const settle = (run: () => void = () => {}) => act(async () => { run(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const file = (id: string) => ({ id, name: `${id}.sysml`, content: `package ${id} {}`, updatedAt: '' });
const type = (text: string) => settle(() => editor!.onChange(text));
const sent: [string, string][] = [];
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

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  sent.length = 0;
  h.get = async (_p, f) => file(f);
  h.update = async (_p, f, text) => { sent.push([f, text]); return file(f); };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('EditorPage: another file is opened', () => {
  it('nothing can be typed into the new file while the old text is still shown', async () => {
    await open();
    let arrive!: (f: unknown) => void;
    h.get = () => new Promise((r) => { arrive = r; });
    await settle(() => go('/projects/p1/files/f2'));
    if (editor) await type('package f1 { part x; }'); // a key pressed before f2 has arrived
    await wait(2000);
    expect(sent.filter(([f]) => f === 'f2')).toEqual([]);
    await settle(() => arrive(file('f2')));
    expect(screen.getByTestId('text').textContent).toBe('package f2 {}');
  });

  it('a late answer for the first file does not replace the second one', async () => {
    let late!: (f: unknown) => void;
    h.get = (_p, f) => (f === 'f1' ? new Promise((r) => { late = r; }) : Promise.resolve(file(f)));
    await open();
    await settle(() => go('/projects/p1/files/f2'));
    await settle(() => late(file('f1')));
    expect(screen.getByTestId('text').textContent).toBe('package f2 {}');
  });
});

describe('EditorPage: saving', () => {
  it('saves what was just typed when the page is left', async () => {
    await open();
    await type('package f1 { part x; }');
    await settle(() => go('/projects'));
    await wait(2000);
    expect(sent).toEqual([['f1', 'package f1 { part x; }']]);
  });

  it('saves it into its own file when another file is opened', async () => {
    await open();
    await type('package f1 { part x; }');
    await settle(() => go('/projects/p1/files/f2'));
    await type('package f2 { part y; }');
    await wait(2000);
    expect(sent).toEqual([['f1', 'package f1 { part x; }'], ['f2', 'package f2 { part y; }']]);
  });

  it('asks before the tab is closed with unsaved text, and only then', async () => {
    await open();
    const closing = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    expect(closing()).toBe(false);
    await type('package f1 { part x; }');
    expect(closing()).toBe(true);
    await wait(2000);
    expect(closing()).toBe(false);
  });

  it('sends saves one after the other, so an older one cannot land last', async () => {
    const held: Held[] = [];
    h.update = (_p, f, text) => new Promise((r, fail) => { held.push({ file: f, text, done: () => r(file(f)), fail }); });
    await open();
    await type('bir');
    await wait(1600);
    await type('iki');
    await wait(1600);
    await type('uc');
    await wait(1600);
    expect(held.map((x) => x.text)).toEqual(['bir']);
    await settle(() => held[0].done());
    expect(held.map((x) => x.text)).toEqual(['bir', 'uc']); // "iki" is already out of date
    expect(screen.queryByText('common.saved')).toBeNull();
    await settle(() => held[1].done());
    expect(screen.getByText('common.saved')).toBeInTheDocument();
  });

  it('does not say "saved" when the save failed, and Save tries again', async () => {
    const ok = h.update;
    h.update = async () => { throw new Error('Failed to fetch'); };
    await open();
    await type('package f1 { part x; }');
    await wait(1600);
    expect(screen.queryByText('common.saved')).toBeNull();
    expect(screen.getByText('editor.save_failed')).toBeInTheDocument();
    h.update = ok;
    await settle(() => save());
    expect(sent).toEqual([['f1', 'package f1 { part x; }']]);
    expect(screen.getByText('common.saved')).toBeInTheDocument();
  });
});

describe('EditorPage: a refused action', () => {
  it('a failed Save keeps the text on the screen', async () => {
    h.update = async () => { throw new Error('Conflict'); };
    await open();
    await type('package f1 { part x; }');
    await settle(() => save());
    expect(screen.getByTestId('text').textContent).toBe('package f1 { part x; }');
    expect(screen.getByRole('alert')).toHaveTextContent('Conflict');
  });

  it('so does an element someone else has checked out', async () => {
    h.checkOut = async () => { throw new Error('Element is checked out'); };
    await open();
    await settle(() => editor!.onCheckOut('Motor'));
    expect(screen.getByTestId('text')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Element is checked out');
  });

  it('a file that cannot be opened still shows only the reason', async () => {
    h.get = async () => { throw new Error('File not found'); };
    await open();
    expect(screen.getByText('File not found')).toBeInTheDocument();
    expect(editor).toBeNull();
  });
});
