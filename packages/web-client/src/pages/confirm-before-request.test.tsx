import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

/** Every question of the Projects and Settings pages: no request before "yes", exactly one after it. */
const READS: Record<string, unknown> = {
  'projects.list': [
    { id: 'p1', name: 'Benim', projectType: 'USER', ownerId: 'u1', depth: 0, payandaLinked: false },
    { id: 'p2', name: 'Baglı', projectType: 'USER', ownerId: 'u1', depth: 0, payandaLinked: true },
    { id: 'p3', name: 'Paylasilan', projectType: 'USER', ownerId: 'u2', depth: 0, shareRole: 'EDITOR', shareId: 'sh3' },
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
      return {};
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
