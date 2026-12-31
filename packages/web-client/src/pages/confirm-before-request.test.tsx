import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/** Every question of the Projects and Settings pages: no request before the answer, one action after it. */
const READS: Record<string, unknown> = {
  'projects.list': [
    { id: 'p1', name: 'Benim', projectType: 'USER', ownerId: 'u1', depth: 0, payandaLinked: false },
    { id: 'p2', name: 'Baglı', projectType: 'USER', ownerId: 'u1', depth: 0, payandaLinked: true },
    { id: 'p3', name: 'Paylasilan', projectType: 'USER', ownerId: 'u2', depth: 0, shareRole: 'EDITOR', shareId: 'sh3' },
    { id: 'p4', name: 'Salt okunur', projectType: 'USER', ownerId: 'u2', depth: 0, shareRole: 'VIEWER', shareId: 'sh4' },
  ],
  'files.list': [{ id: 'f1', name: 'M.sysml', size: 10 }],
  'projectShares.invitations': [
    { id: 'i1', projectName: 'A', role: 'VIEWER', status: 'PENDING', invitedBy: { email: 'a@x.com' } },
    { id: 'i2', projectName: 'B', role: 'VIEWER', status: 'AWAITING_OWNER', invitedBy: { email: 'b@x.com' } },
  ],
  'projectShares.awaitingConfirmation': [{ id: 'w1', projectId: 'p1', projectName: 'Benim', email: 'c@x.com', role: 'VIEWER' }],
  'startups.list': [{ id: 's1', name: 'Kurum', slug: 'kurum' }],
  'startups.members.list': [{ id: 'm1', userId: 'u9', role: 'STARTUP_USER', user: { name: 'Can', email: 'can@x.com' } }],
  'startups.invitations.list': [{ id: 'v1', email: 'd@x.com', role: 'STARTUP_USER' }],
  'bugReports.list': { total: 1, reports: [{ id: 'b1', status: 'OPEN', description: 'x', createdAt: '2026-12-31T00:00:00Z', user: { name: 'N', email: 'n@x.com' } }] },
};
const writes = vi.fn();
vi.mock('../services/api-client.js', () => {
  const node = (path: string): unknown => new Proxy(() => {}, {
    get: (_t, key) => node(path ? `${path}.${String(key)}` : String(key)),
    apply: async (_t, _this, args) => {
      if (path in READS) return READS[path];
      if (path === 'users.getFeatureFlags') return {}; // read by the account tab
      writes(path, ...args);
      return { id: 'x', name: 'x', size: 0 };
    },
  });
  return { api: node('') };
});
vi.mock('react-i18next', async (original) => {
  const t = (k: string) => k;
  return { ...(await original<object>()), useTranslation: () => ({ t }) };
});
vi.mock('../components/Layout/Header.js', () => ({ default: () => null }));
vi.mock('./lazy-pages.js', () => ({ loadEditor: async () => {}, preloadEditorWhenIdle: () => undefined }));

import ProjectsPage from './ProjectsPage';
import SettingsPage from './SettingsPage';
import { ConfirmDialogHost } from '../components/ConfirmDialog';
import { useAuthStore } from '../store/auth';

const settle = (run: () => void = () => {}) => act(async () => { run(); });
const click = (text: string) => settle(() => { fireEvent.click(screen.getAllByText(text)[0]); });
const menu = async (row: string, item: string) => {
  await settle(() => { fireEvent.contextMenu(screen.getAllByText(row)[0]); });
  await click(item);
};
const settings = async (tab: string) => { await click(tab); };

const CASES: [string, 'projects' | 'settings', () => Promise<void>, string, unknown[], 'cancel' | 'ok'][] = [
  ['withdraw an acceptance', 'projects', () => click('share.withdraw'), 'share.confirm_withdraw', ['projectShares.leave', 'i2'], 'cancel'],
  ['reject a waiting share', 'projects', () => click('share.reject'), 'share.confirm_remove', ['projects.shares.revoke', 'p1', 'w1'], 'cancel'],
  ['decline an invitation', 'projects', () => click('share.decline'), 'share.confirm_decline', ['projectShares.decline', 'i1'], 'cancel'],
  ['delete a project', 'projects', () => menu('Benim', 'projects.menu_delete'), 'projects.confirm_delete_project', ['projects.delete', 'p1'], 'cancel'],
  ['link to Payanda', 'projects', () => menu('Benim', 'projects.menu_payanda_link'), 'projects.confirm_payanda_link', ['projects.setPayandaLink', 'p1', true], 'ok'],
  ['unlink from Payanda', 'projects', () => menu('Baglı', 'projects.menu_payanda_unlink'), 'projects.confirm_payanda_unlink', ['projects.setPayandaLink', 'p2', false], 'cancel'],
  ['leave a shared project', 'projects', () => menu('Paylasilan', 'share.menu_leave'), 'share.confirm_leave', ['projectShares.leave', 'sh3'], 'cancel'],
  ['delete a file', 'projects', async () => { await click('Benim'); await menu('M.sysml', 'projects.menu_delete'); }, 'projects.confirm_delete_file', ['files.delete', 'p1', 'f1'], 'cancel'],
  ['delete an enterprise', 'settings', async () => { await settings('settings.tab_enterprises'); await click('settings.btn_delete_short'); }, 'settings.confirm_delete_enterprise', ['startups.delete', 's1'], 'cancel'],
  ['remove a member', 'settings', async () => { await settings('settings.tab_enterprises'); await click('Kurum'); await click('settings.btn_remove'); }, 'settings.confirm_remove_member', ['startups.members.remove', 's1', 'u9'], 'cancel'],
  ['revoke an enterprise invitation', 'settings', async () => { await settings('settings.tab_enterprises'); await click('Kurum'); await click('settings.btn_revoke'); }, 'settings.confirm_revoke_invitation', ['startups.invitations.revoke', 's1', 'v1'], 'cancel'],
  ['delete a bug report', 'settings', async () => { await settings('settings.tab_bug_reports'); await click('settings.action_delete'); }, 'settings.confirm_delete_bug_report', ['bugReports.delete', 'b1'], 'cancel'],
];

beforeEach(() => {
  writes.mockReset();
  useAuthStore.setState({ token: 't', user: { id: 'u1', email: 'u@x.com', name: 'U', role: 'ADMIN' } as never });
});
afterEach(cleanup);

describe.each(CASES)('%s', (_name, page, start, question, request, firstFocus) => {
  beforeEach(async () => {
    render(<MemoryRouter>{page === 'projects' ? <ProjectsPage /> : <SettingsPage />}<ConfirmDialogHost /></MemoryRouter>);
    await settle();
    await start();
    expect(writes).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveTextContent(question);
    expect(screen.getByText(`common.${firstFocus}`)).toHaveFocus();
  });

  it('sends nothing on "no"', async () => {
    await click('common.cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(writes).not.toHaveBeenCalled();
  });

  it('sends its request once on "yes"', async () => {
    const yes = screen.getByText('common.ok');
    await settle(() => { fireEvent.click(yes); fireEvent.click(yes); });
    expect(writes.mock.calls).toEqual([request]);
  });
});

const NAMES: [string, 'projects' | 'settings', () => Promise<void>, string, string, string, unknown[]][] = [
  ['create a file', 'projects', async () => { await click('Benim'); await click('projects.new_file_button'); }, 'projects.prompt_file_name', '', ' Yeni.txt ',
    ['files.create', 'p1', 'Yeni.sysml', 'package Yeni {\n  // SysML v2 model\n}\n']],
  ['create a subproject', 'projects', () => menu('Benim', 'projects.menu_new_subproject'), 'projects.prompt_subproject_name', '', ' Alt ', ['projects.create', 'Alt', undefined, 'p1']],
  ['rename a project', 'projects', () => menu('Benim', 'projects.menu_rename'), 'projects.prompt_rename_project', 'Benim', ' Yeni ', ['projects.rename', 'p1', 'Yeni']],
  ['rename a file', 'projects', async () => { await click('Benim'); await menu('M.sysml', 'projects.menu_rename'); }, 'projects.prompt_rename_file', 'M', 'Yeni.sysml', ['files.rename', 'p1', 'f1', 'Yeni.sysml']],
  ['rename an enterprise', 'settings', async () => { await settings('settings.tab_enterprises'); await click('settings.btn_rename_short'); }, 'settings.prompt_rename_enterprise', 'Kurum', ' Yeni ', ['startups.update', 's1', { name: 'Yeni' }]],
];

describe.each(NAMES)('%s', (_name, page, start, question, current, typed, request) => {
  const text = () => screen.getByRole<HTMLInputElement>('textbox', { name: question });
  const enter = (value: string) => { fireEvent.change(text(), { target: { value } }); };
  beforeEach(async () => {
    render(<MemoryRouter>{page === 'projects' ? <ProjectsPage /> : <SettingsPage />}<ConfirmDialogHost /></MemoryRouter>);
    await settle();
    await start();
    expect(text().value).toBe(current);
    expect(text().selectionEnd).toBe(current.length);
  });

  it('sends nothing before the answer or on Cancel', async () => {
    enter(typed);
    expect(writes).not.toHaveBeenCalled();
    await click('common.cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes).not.toHaveBeenCalled();
  });

  it('sends nothing for an empty, blank or unchanged name', async () => {
    await click('common.ok');
    for (const blank of ['', '   ']) {
      await start();
      enter(blank);
      await click('common.ok');
    }
    expect(writes).not.toHaveBeenCalled();
  });

  it('sends the name once', async () => {
    enter(typed);
    const yes = screen.getByText('common.ok');
    await settle(() => { fireEvent.click(yes); fireEvent.click(yes); });
    expect(writes.mock.calls).toEqual([request]);
  });
});

it('refuses a file name that is only an extension', async () => {
  render(<MemoryRouter><ProjectsPage /><ConfirmDialogHost /></MemoryRouter>);
  await settle();
  await click('Benim');
  await click('projects.new_file_button');
  fireEvent.change(screen.getByRole('textbox', { name: 'projects.prompt_file_name' }), { target: { value: '.sysml' } });
  await click('common.ok');
  expect(screen.getByText('projects.err_invalid_file_name')).toBeInTheDocument();
  expect(writes).not.toHaveBeenCalled();
});

describe.each([
  ['move', 'Benim', 'projects.menu_move_to', 'projects.prompt_move_header', ['Baglı', 'Paylasilan'], [['files.move', 'p1', 'f1', 'p3']]],
  ['copy', 'Salt okunur', 'projects.menu_copy_to_my_project', 'projects.prompt_copy_header', ['Benim', 'Baglı', 'Paylasilan'], [['files.get', 'p4', 'f1'], ['files.create', 'p3', 'M.sysml', undefined]]],
])('%s a file', (_name, from, item, question, targets, requests) => {
  beforeEach(async () => {
    render(<MemoryRouter><ProjectsPage /><ConfirmDialogHost /></MemoryRouter>);
    await settle();
    await click(from);
    await menu('M.sysml', item);
    expect(screen.getByRole('radiogroup', { name: question })).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(targets);
  });

  it('sends nothing before the answer or on Cancel', async () => {
    await settle(() => { fireEvent.click(screen.getByRole('radio', { name: 'Paylasilan' })); });
    expect(writes).not.toHaveBeenCalled();
    await click('common.cancel');
    expect(writes).not.toHaveBeenCalled();
  });

  it('goes to the chosen project once', async () => {
    await settle(() => { fireEvent.click(screen.getByRole('radio', { name: 'Paylasilan' })); });
    const yes = screen.getByText('common.ok');
    await settle(() => { fireEvent.click(yes); fireEvent.click(yes); });
    expect(writes.mock.calls).toEqual(requests);
  });
});
