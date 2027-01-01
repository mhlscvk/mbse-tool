import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';

/** Text that could not be saved stays in the tab for the same user; signing out leaves no model text behind. */
const server = vi.hoisted(() => ({
  file: { id: 'f1', name: 'M.sysml', content: '', version: '' },
  sent: [] as string[],
  answer: null as null | (() => Promise<void>),
}));
let editor: { value: string; onChange: (text: string) => void };
let go: (to: string) => void;
vi.mock('react-i18next', () => { const t = (k: string) => k; return { useTranslation: () => ({ t }), Trans: () => null, initReactI18next: { type: '3rdParty', init: () => {} } }; });
vi.mock('../services/api-client.js', () => ({
  api: {
    projects: { list: async () => [{ id: 'p2', name: 'Öteki' }], get: async () => ({ id: 'p1', name: 'P', projectType: 'USER' }) },
    files: {
      get: async () => ({ ...server.file }),
      list: async () => [],
      update: async (_p: string, _f: string, text: string) => {
        await server.answer?.();
        server.sent.push(text);
        server.file = { ...server.file, content: text, version: `own-${server.sent.length}` };
        return { ...server.file };
      },
      partNumbers: async () => ({ applies: false, unchecked: null, issues: [] }),
    },
    elementLocks: { list: async () => [] },
    notifications: { summary: async () => ({ notifications: [], unread: 0 }) },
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
vi.mock('../components/LanguageSwitcher.js', () => ({ default: () => null }));

import EditorPage from './EditorPage';
import Header from '../components/Layout/Header';
import { ConfirmDialogHost } from '../components/ConfirmDialog';
import { useAuthStore } from '../store/auth';

function Go() { go = useNavigate(); return null; }
function IfSignedIn({ children }: { children: React.ReactNode }) { return useAuthStore((s) => s.token) ? <>{children}</> : <p>giriş</p>; }
const settle = (run: () => void = () => {}) => act(async () => { run(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const type = (text: string) => settle(() => editor.onChange(text));
const click = (name: string) => settle(() => fireEvent.click(screen.getByRole('button', { name })));
const signOut = async () => { await click('nav.account_menu'); await settle(() => fireEvent.click(screen.getByRole('menuitem', { name: 'nav.logout' }))); };
const text = () => screen.getByTestId('text').textContent;
const stored = () => Object.values({ ...sessionStorage }).join(' ');
const signIn = (id: string) => useAuthStore.setState({ token: 't', user: { id, email: `${id}@x.com`, name: id, role: 'editor' } as never });
const expired = async () => { useAuthStore.getState().clearAuth(); throw new Error('Unauthorized'); };
const refused = async () => { throw new Error('Failed to fetch'); };
const choose = async (option: string) => {
  await settle(() => fireEvent.click(screen.getByLabelText(option)));
  await click('common.ok');
};

const open = async () => {
  render(
    <MemoryRouter initialEntries={['/projects/p1/files/f1']}>
      <Routes>
        <Route path="/projects/:projectId/files/:fileId" element={<IfSignedIn><EditorPage /></IfSignedIn>} />
        <Route path="*" element={<Header />} />
      </Routes>
      <Go />
      <ConfirmDialogHost />
    </MemoryRouter>,
  );
  await settle();
};
/** Typed, but the session had expired when it was saved: the page is gone. */
const loseSession = async () => {
  await open();
  server.answer = expired;
  await type('kayıp');
  await wait(2000);
  expect(screen.getByText('giriş')).toBeTruthy();
  server.answer = null;
};

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  Object.assign(server, { file: { id: 'f1', name: 'M.sysml', content: 'ilk', version: 't0' }, sent: [], answer: null });
  signIn('u1');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('EditorPage: text that was not saved when the session ended', () => {
  it('is offered to the same user, and is sent only when Save is pressed', async () => {
    await loseSession();
    await settle(() => signIn('u1'));
    expect(text()).toBe('ilk');
    expect(screen.getByRole('dialog')).toHaveTextContent('editor.draft_found');
    await choose('editor.draft_restore');
    expect(text()).toBe('kayıp');
    expect(screen.getByRole('alert')).toHaveTextContent('editor.draft_restored');
    await wait(5000);
    expect(server.sent).toEqual([]);
    await click('common.save');
    expect(server.sent).toEqual(['kayıp']);
    expect(stored()).not.toContain('"text"');
  });

  it('says so when the file has changed since', async () => {
    await loseSession();
    server.file = { ...server.file, content: 'onların', version: 't1' };
    await settle(() => signIn('u1'));
    expect(screen.getByRole('dialog')).toHaveTextContent('editor.draft_found_changed');
    await choose('editor.draft_restore');
    expect(screen.getByRole('alert')).toHaveTextContent('editor.draft_restored_changed');
    await settle(() => go('/projects'));
    expect(server.sent).toEqual([]);
  });

  it('is deleted when the user says so, and kept when the question is closed', async () => {
    await loseSession();
    await settle(() => signIn('u1'));
    await click('common.cancel');
    expect(text()).toBe('ilk');
    await settle(() => go('/projects'));
    await settle(() => go('/projects/p1/files/f1'));
    await choose('editor.draft_delete');
    expect(text()).toBe('ilk');
    expect(stored()).not.toContain('kayıp');
  });

  it('is not shown to someone else who signs in in the same tab', async () => {
    await loseSession();
    await settle(() => signIn('u2'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTitle('editor.undo_title')).toBeDisabled();
  });

  it('is not asked about when the save had arrived after all, or arrives after leaving', async () => {
    await loseSession();
    server.file = { ...server.file, content: 'kayıp', version: 't1' };
    await settle(() => signIn('u1'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await type('çıkarken');
    await settle(() => go('/projects'));
    expect(server.sent).toEqual(['çıkarken']);
    expect(stored()).not.toContain('çıkarken');
  });
});

describe('EditorPage: signing out', () => {
  const signedOut = () => useAuthStore.getState().token === null;

  it('saves first, then leaves no model text in the tab', async () => {
    await open();
    await type('bir');
    await wait(2000);
    await type('iki');
    expect(stored()).toContain('ilk'); // the undo history
    await signOut();
    expect(server.sent).toEqual(['bir', 'iki']);
    expect(signedOut()).toBe(true);
    expect(sessionStorage.length).toBe(0);
  });

  it('asks when the text cannot be saved: stay keeps it, leave deletes it', async () => {
    await open();
    server.answer = refused;
    await type('kaydedilemeyen');
    await signOut();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('editor.confirm_sign_out_unsaved');
    await click('common.cancel');
    expect(signedOut()).toBe(false);
    expect(text()).toBe('kaydedilemeyen');
    await signOut();
    await click('common.ok');
    expect(signedOut()).toBe(true);
    expect(sessionStorage.length).toBe(0);
  });

  it('does not wait forever for a save that gets no answer', async () => {
    await open();
    server.answer = () => new Promise(() => {});
    await type('yanıtsız');
    await signOut();
    await wait(5000);
    await click('common.ok');
    expect(signedOut()).toBe(true);
    expect(sessionStorage.length).toBe(0);
  });

  it('on another page asks about text that was left unsaved', async () => {
    await open();
    server.answer = refused;
    await type('kaydedilemeyen');
    await settle(() => go('/projects'));
    await signOut();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('nav.confirm_sign_out_drafts');
    await click('common.ok');
    expect(signedOut()).toBe(true);
    expect(sessionStorage.length).toBe(0);
  });
});

describe('EditorPage: opening another project from the top bar', () => {
  const pick = async () => {
    await settle(() => fireEvent.click(screen.getByRole('button', { name: /^nav\.choose_project/ })));
    await settle(() => fireEvent.click(screen.getByRole('option', { name: 'Öteki' })));
  };
  const here = () => screen.queryByTestId('text') !== null;

  it('saves first, without a question', async () => {
    await open();
    await type('bir');
    await pick();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(server.sent).toEqual(['bir']);
    expect(here()).toBe(false);
  });

  it('asks when the text cannot be saved: stay keeps it, leave keeps it as a draft', async () => {
    await open();
    server.answer = refused;
    await type('kaydedilemeyen');
    await pick();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('editor.confirm_leave_unsaved');
    await click('common.cancel');
    expect(text()).toBe('kaydedilemeyen');
    await pick();
    await click('common.ok');
    expect(here()).toBe(false);
    await settle(() => go('/projects/p1/files/f1'));
    expect(screen.getByRole('dialog')).toHaveTextContent('editor.draft_found');
    await choose('editor.draft_restore');
    expect(text()).toBe('kaydedilemeyen');
  });
});
