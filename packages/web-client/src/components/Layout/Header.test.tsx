import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const updatePreferences = vi.fn();
const listProjects = vi.fn();
const notification = { id: 'n1', projectId: 'p1', fileId: 'f1', elementName: 'Motor', projectName: 'P', fileName: 'a.sysml', read: false, createdAt: '2027-01-01T00:00:00Z', requester: { id: 'x', name: 'Ada', email: '' } };
vi.mock('../../services/api-client.js', () => ({ api: {
  projects: { list: () => listProjects() },
  users: { updatePreferences: (...a: unknown[]) => updatePreferences(...a) },
  notifications: { summary: async () => ({ notifications: [notification], unread: 1 }), markRead: async () => notification, markAllRead: async () => ({}) },
} }));

import { useAuthStore } from '../../store/auth';
import { useI18nStore } from '../../store/i18n';
import { useRecentFilesStore } from '../../store/recent-files';
import en from '../../i18n/en.json';
import trTexts from '../../i18n/tr.json';
import Header from './Header';

const TEXTS = { tr: trTexts.nav, en: en.nav };
const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search + (l.state ? JSON.stringify(l.state) : '')}</output>; };
const open = async (path = '/projects', props: React.ComponentProps<typeof Header> = {}) => {
  await act(async () => { render(<MemoryRouter initialEntries={[path]}><Header {...props} /><Where /></MemoryRouter>); });
};
const signIn = (role: string | null) => useAuthStore.setState(role
  ? { token: 't', user: { id: 'u1', email: 'ada@deneme.test', name: 'Ada', role } as never } : { token: null, user: null });
const nav = (lang: 'tr' | 'en' = 'tr') => TEXTS[lang];
const account = () => screen.getByRole('button', { name: nav().account_menu });
const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });
const focused = () => document.activeElement?.textContent;

beforeEach(async () => {
  updatePreferences.mockReset().mockResolvedValue({});
  listProjects.mockReset().mockResolvedValue([{ id: 'p1', name: 'Isı Kutusu', children: [{ id: 'p2', name: 'Elektronik' }] }, { id: 'p3', name: 'Sıra Çağrı' }]);
  await act(async () => { useI18nStore.getState().setLanguage('tr'); });
  useRecentFilesStore.setState({ entries: [1, 2, 3, 4, 5, 6].map((n) => ({ projectId: 'p1', projectName: 'Proje', fileId: `f${n}`, fileName: `d${n}.sysml`, accessedAt: n })) });
  signIn('EDITOR');
});
afterEach(cleanup);

describe.each(['tr', 'en'] as const)('what the bar shows (%s)', (lang) => {
  beforeEach(async () => { await act(async () => { useI18nStore.getState().setLanguage(lang); }); });

  it.each(['EDITOR', 'admin'])('signed in as %s: the bell and the account menu, everything else in the menu', async (role) => {
    signIn(role);
    useRecentFilesStore.setState({ entries: [] });
    await open('/projects');
    const bell = nav(lang).notifications_unread.replace('{{count}}', '1');
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.title)).toEqual([nav(lang).choose_project, bell, nav(lang).account_menu]);
    fireEvent.click(screen.getByRole('button', { name: nav(lang).account_menu }));
    const menu = screen.getByRole('menu', { name: nav(lang).account_menu });
    expect(menu).toHaveTextContent('ada@deneme.test');
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([nav(lang).training, nav(lang).settings, nav(lang).logout]);
    expect(within(menu).getByRole('menuitemradio', { checked: true })).toHaveTextContent(lang === 'tr' ? 'Türkçe' : 'English');
  });

  it('signed out: signing in, an account and the language; no bell, no account menu', async () => {
    signIn(null);
    await open('/training');
    expect(screen.getByRole('link', { name: nav(lang).sign_in })).toHaveAttribute('href', '/login?next=%2Ftraining');
    expect(screen.getByRole('link', { name: nav(lang).sign_up })).toHaveAttribute('href', '/login?mode=register&next=%2Ftraining');
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([nav(lang).language_switcher_label]);
  });
});

describe('account menu with the keyboard', () => {
  it('opens on its first item, is walked with the arrows, and Escape gives the focus back', async () => {
    await open();
    account().focus();
    expect(account()).toHaveAttribute('aria-expanded', 'false');
    key('ArrowDown');
    expect(account()).toHaveAttribute('aria-expanded', 'true');
    expect(focused()).toBe(nav().training);
    key('ArrowDown');
    expect(focused()).toBe(nav().settings);
    key('End');
    expect(focused()).toBe(nav().logout);
    key('ArrowDown');
    expect(focused()).toBe(nav().training);
    key('ArrowUp');
    expect(focused()).toBe(nav().logout);
    key('Home');
    expect(focused()).toBe(nav().training);
    key('Escape');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(account());
  });

  it('Tab and a click elsewhere close it', async () => {
    await open();
    fireEvent.click(account());
    key('Tab');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(account());
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens a recent file (five are shown), changes the language, signs out', async () => {
    await open();
    fireEvent.click(account());
    expect(screen.getAllByRole('menuitem', { name: /sysml/ })).toHaveLength(5);
    fireEvent.click(screen.getByRole('menuitem', { name: /d2\.sysml/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/projects/p1/files/f2');
    fireEvent.click(account());
    await act(async () => { fireEvent.click(screen.getByRole('menuitemradio', { name: 'English' })); });
    expect(updatePreferences).toHaveBeenCalledWith('en');
    fireEvent.click(screen.getByRole('button', { name: en.nav.account_menu }));
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: en.nav.logout })); });
    expect(useAuthStore.getState().token).toBeNull();
    expect(screen.getByTestId('where')).toHaveTextContent('/login');
  });

  it('staying when asked keeps the user signed in', async () => {
    await open('/projects/p1/files/f1', { beforeSignOut: async () => false });
    fireEvent.click(account());
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: nav().logout })); });
    expect(useAuthStore.getState().token).toBe('t');
  });
});

it('the bell opens its list, Escape closes it, a notification leads to its file', async () => {
  await open();
  const bell = () => screen.getByRole('button', { name: /^Bildirimler/ });
  fireEvent.click(bell());
  bell().focus();
  key('Escape');
  expect(screen.queryByRole('region')).toBeNull();
  fireEvent.click(bell());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Motor/ })); });
  expect(screen.getByTestId('where')).toHaveTextContent('/projects/p1/files/f1');
  expect(bell()).toHaveAccessibleName(nav().notifications);
});

it('the state of the file stands next to Save', async () => {
  const onSave = vi.fn();
  await open('/projects/p1/files/f1', { title: 'a.sysml', status: <span>Kaydedildi</span>, showSave: true, onSave });
  const save = screen.getByRole('button', { name: trTexts.common.save });
  expect(save.previousElementSibling).toHaveTextContent('Kaydedildi');
  fireEvent.click(save);
  expect(onSave).toHaveBeenCalledTimes(1);
});

describe('choosing a project', () => {
  const project = { id: 'p3', name: 'Sıra Çağrı' };
  const picker = () => screen.getByRole('button', { name: new RegExp(`^${nav().choose_project}`) });
  const openList = async () => { await act(async () => { fireEvent.click(picker()); }); };
  const names = () => screen.getAllByRole('option').map((o) => o.textContent);

  it.each(['/settings', '/training', '/projects/p3/files/f1'])('%s: the list is asked for only when it is opened', async (path) => {
    await open(path, { title: 'x' });
    expect(picker()).toHaveTextContent(nav().projects);
    expect(listProjects).not.toHaveBeenCalled();
    await openList();
    expect(listProjects).toHaveBeenCalledTimes(1);
    expect(names()).toEqual([nav().all_projects, 'Isı Kutusu', 'Elektronik', 'Sıra Çağrı']);
  });

  it('shows the open project and opens another with the keyboard alone', async () => {
    await open('/projects/p3/files/f1', { project, title: 'a.sysml' });
    expect(picker()).toHaveTextContent('Sıra Çağrı');
    picker().focus();
    await act(async () => { key('ArrowDown'); });
    const box = screen.getByRole('combobox');
    expect(document.activeElement).toBe(box);
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Sıra Çağrı');
    key('ArrowUp');
    expect(box).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'Elektronik' }).id);
    fireEvent.change(box, { target: { value: 'ISI' } });
    expect(names()).toEqual(['Isı Kutusu']);
    await act(async () => { key('Enter'); });
    expect(screen.getByTestId('where')).toHaveTextContent('/projects{"openProject":"p1"}');
  });

  it('Escape closes it and gives the focus back; nothing is opened', async () => {
    await open('/settings');
    await openList();
    key('Escape');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.activeElement).toBe(picker());
    expect(screen.getByTestId('where')).toHaveTextContent('/settings');
  });

  it('asks the page first, and stays when told to', async () => {
    const beforeLeave = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await open('/projects/p3/files/f1', { project, beforeLeave });
    for (const where of ['/projects/p3/files/f1', '/projects{"openProject":"p2"}']) {
      await openList();
      await act(async () => { fireEvent.click(screen.getByRole('option', { name: 'Elektronik' })); });
      expect(screen.getByTestId('where')).toHaveTextContent(where);
    }
  });

  it('says why when the list cannot be read', async () => {
    listProjects.mockRejectedValue(new Error('yanıt yok'));
    await open('/settings');
    await openList();
    expect(screen.getByText('yanıt yok')).toHaveAttribute('role', 'status');
  });
});
