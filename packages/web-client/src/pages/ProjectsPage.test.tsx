import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const p = (id: string, name: string, more = {}) => ({ id, name, projectType: 'USER', ownerId: 'u1', depth: 0, children: [], ...more });
const h = vi.hoisted(() => ({ projects: [] as unknown[], files: {} as Record<string, { id: string; name: string; size: number }[]>, asked: [] as string[], create: null as unknown as (...a: unknown[]) => Promise<unknown>, invitations: [] as unknown[], startups: [] as unknown[] }));
vi.mock('../services/api-client.js', () => ({ api: {
  projects: { list: async () => h.projects, create: (...a: unknown[]) => h.create(...a) },
  files: { list: async (id: string) => { h.asked.push(id); if (!h.files[id]) throw new Error('Forbidden'); return h.files[id]; } },
  projectShares: { invitations: async () => h.invitations, awaitingConfirmation: async () => [] },
  startups: { list: async () => h.startups },
} }));
vi.mock('../components/Layout/Header.js', () => ({ default: () => null }));
vi.mock('./lazy-pages.js', () => ({ loadEditor: async () => {}, preloadEditorWhenIdle: () => undefined }));

import i18n from '../i18n';
import ProjectsPage from './ProjectsPage';
import { useAuthStore } from '../store/auth';
import { useI18nStore } from '../store/i18n';
import { useRecentFilesStore } from '../store/recent-files';

const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
const settle = (run: () => void = () => {}) => act(async () => { run(); });
const open = async () => { render(<MemoryRouter initialEntries={['/projects']}><ProjectsPage /><Where /></MemoryRouter>); await settle(); await settle(); };
const click = (role: string, name: string | RegExp) => settle(() => fireEvent.click(screen.getByRole(role, { name })));
const opened = (...ids: [string, string][]) => useRecentFilesStore.setState({ entries: ids.map(([projectId, fileId], n) => ({ projectId, fileId, projectName: `eski ${projectId}`, fileName: `eski ${fileId}`, accessedAt: -n })) });
const recent = () => within(screen.getByRole('region', { name: 'Son açtıkların' })).getAllByRole('link').map((l) => l.textContent);
const phone = (yes: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: yes, addEventListener: () => {}, removeEventListener: () => {} }));

beforeEach(async () => {
  phone(false);
  localStorage.clear();
  await i18n.changeLanguage('tr');
  useI18nStore.setState({ language: 'tr' });
  useAuthStore.setState({ token: 't', user: { id: 'u1', email: 'u@x.com', name: 'U', role: 'editor' } as never });
  Object.assign(h, {
    projects: [p('e', 'Örnekler', { projectType: 'SYSTEM', isSystem: true }), p('x', 'Examples', { projectType: 'SYSTEM', isSystem: true }),
      p('a', 'Isı Kutusu', { payandaLinked: true, payandaId: 'x', shareCount: 2, children: [p('a1', 'Elektronik', { depth: 1 })] }), p('b', 'Sıra'),
      p('c', 'Ortak', { ownerId: 'u2', shareRole: 'VIEWER', payandaLinked: true })],
    files: { a: [{ id: 'f1', name: 'bir.sysml', size: 1 }, { id: 'f2', name: 'iki.sysml', size: 1 }], a1: [], b: [{ id: 'f3', name: 'üç.sysml', size: 1 }], c: [{ id: 'f4', name: 'dört.sysml', size: 1 }] },
    asked: [], invitations: [], startups: [], create: vi.fn(),
  });
  opened();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the files opened last', () => {
  it('come first, three at most, and open the file', async () => {
    opened(['a', 'f2'], ['b', 'f3'], ['a', 'f1'], ['c', 'f4']);
    await open();
    expect(recent()).toEqual(['iki.sysmlIsı Kutusu', 'üç.sysmlSıra', 'bir.sysmlIsı Kutusu']);
    expect(h.asked).toEqual(['a', 'b']); // once for each project
    await click('link', /iki/);
    expect(screen.getByTestId('where')).toHaveTextContent('/projects/a/files/f2');
  });

  it('do not name a deleted file, a project no longer shared, or a file that cannot be read', async () => {
    opened(['a', 'silinmis'], ['baskasi', 'f9'], ['a1', 'f8'], ['b', 'f3']);
    delete h.files.a1;
    await open();
    expect(recent()).toEqual(['üç.sysmlSıra']);
    expect(document.body.textContent).not.toMatch(/eski/);
    expect(h.asked).not.toContain('baskasi');
    expect(useRecentFilesStore.getState().entries.map((e) => e.fileId)).not.toContain('silinmis');
  });

  it('without any: the list, a way to start, and no request for files', async () => {
    await open();
    expect(screen.queryByRole('region', { name: 'Son açtıkların' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Yeni proje' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sıra/ })).toBeInTheDocument();
    expect(h.asked).toEqual([]);
  });
});

describe('the list of projects', () => {
  it('is searched without the Turkish letters, with the project a hit lies in', async () => {
    await open();
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'ELEKTRONİK' } });
    expect(screen.getByText('Elektronik')).toBeInTheDocument();
    expect(screen.getByText('Isı Kutusu')).toBeInTheDocument();
    expect(screen.queryByText('Sıra')).toBeNull();
    fireEvent.change(search, { target: { value: 'sira' } });
    expect(screen.getByText('Sıra')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'yok böyle' } });
    expect(screen.getByText('Sonuç yok')).toBeInTheDocument();
  });

  it('has sections that fold and stay folded, and only the examples of the language', async () => {
    await open();
    expect(screen.queryByText('Examples')).toBeNull();
    await click('button', 'Kişisel');
    expect(screen.getByRole('button', { name: 'Kişisel' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Sıra')).toBeNull();
    cleanup();
    await open();
    expect(screen.queryByText('Sıra')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'sıra' } });
    expect(screen.getByText('Sıra')).toBeInTheDocument(); // found also in a folded section
  });

  it('shows one badge at most', async () => {
    await open();
    expect(screen.getByRole('button', { name: /^.?Isı Kutusu/ })).toHaveTextContent('Paylaşıldı 2');
    expect(screen.queryByText('Payanda')).toBeNull();
    expect(screen.getByText('Paylaşılan · görüntüleme')).toBeInTheDocument();
  });
});

describe('a new project', () => {
  it('is asked for in a small window, and is opened', async () => {
    h.startups = [{ id: 's1', name: 'Kurum' }];
    h.create = vi.fn(async () => p('b', 'Yeni'));
    await open();
    await click('button', 'Yeni proje');
    fireEvent.change(screen.getByRole('textbox', { name: 'Proje adı' }), { target: { value: ' Yeni ' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Kimin projesi' }), { target: { value: 's1' } });
    await click('button', 'Oluştur');
    expect(h.create).toHaveBeenCalledWith('Yeni', undefined, undefined, 'STARTUP', 's1');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('üç.sysml')).toBeInTheDocument();
  });

  it('stays in the window when it is refused; Escape closes it and gives the focus back', async () => {
    h.create = vi.fn(async () => { throw new Error('ad alınmış'); });
    await open();
    screen.getByRole('button', { name: 'Yeni proje' }).focus();
    await click('button', 'Yeni proje');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'A' } });
    await click('button', 'Oluştur');
    expect(screen.getByRole('alert')).toHaveTextContent('ad alınmış');
    expect(screen.getByRole('textbox')).toHaveValue('A');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Yeni proje' }));
  });
});

describe('"Diğer" of a project', () => {
  const items = async (project: RegExp) => {
    await click('button', project);
    await click('button', /^Diğer/);
    return screen.getAllByRole('menuitem').map((i) => i.textContent);
  };
  it('has everything the owner can do', async () => {
    await open();
    expect(await items(/^.?Isı Kutusu/)).toEqual(['.sysml yükle', 'Yeniden adlandır', expect.stringMatching(/^Paylaş.* \(2\)$/), 'Yeni alt proje', "plm'de aç", 'Payanda bağlantısını kaldır', 'İndir', 'Sil']);
  });
  it('has neither upload nor the owner\'s actions in a project shared for viewing', async () => {
    await open();
    expect(await items(/^Ortak/)).toEqual(['İndir']);
    expect(screen.queryByRole('button', { name: 'Yeni dosya' })).toBeNull();
  });
});

it('on phones: the list first, then the project alone, and back', async () => {
  phone(true);
  opened(['b', 'f3']);
  await open();
  expect(recent()).toEqual(['üç.sysmlSıra']);
  await click('button', /^Sıra/);
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.getByText('üç.sysml')).toBeInTheDocument();
  await click('button', /Projeler$/);
  expect(screen.getByRole('searchbox')).toBeInTheDocument();
  expect(recent()).toEqual(['üç.sysmlSıra']);
});

it('an invitation is one line with its answers', async () => {
  h.invitations = [{ id: 'i', role: 'VIEWER', projectName: 'Davet', invitedBy: { name: 'Ada', email: 'ada@x.com' }, status: 'PENDING' }];
  await open();
  const line = screen.getByTitle(/^Ada \(ada@x\.com\), "Davet"/).parentElement!;
  expect(within(line).getAllByRole('button').map((b) => b.textContent)).toEqual(['Kabul et', 'Reddet']);
});
