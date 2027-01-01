import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { act, render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Project, ProjectShare } from '@systemodel/shared-types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o?.email ? `${k}:${o.email}` : k) }),
}));
const list = vi.fn();
const create = vi.fn();
const revoke = vi.fn();
const confirmFn = vi.fn();
vi.mock('../../services/api-client.js', () => ({
  api: { projects: { shares: { list: (...a: unknown[]) => list(...a), create: (...a: unknown[]) => create(...a), updateRole: vi.fn(), confirm: (...a: unknown[]) => confirmFn(...a), revoke: (...a: unknown[]) => revoke(...a) } } },
}));

import ShareDialog from './ShareDialog';
import { ConfirmDialogHost } from '../ConfirmDialog';

const project = { id: 'p1', name: 'Perde' } as Project;
const share = (over: Partial<ProjectShare>): ProjectShare => ({
  id: 's1', email: 'bob@x.com', role: 'VIEWER', status: 'PENDING', expired: false,
  createdAt: '2026-12-16T00:00:00Z', acceptedAt: null, confirmedAt: null, userName: null, ...over,
});

afterEach(cleanup);
beforeEach(() => { vi.resetAllMocks(); });

describe('ShareDialog', () => {
  it('lists shares with their status', async () => {
    list.mockResolvedValue([
      share({}),
      share({ id: 's2', email: 'eve@x.com', status: 'ACCEPTED', userName: 'Eve', role: 'EDITOR' }),
      share({ id: 's3', email: 'old@x.com', expired: true }),
    ]);
    render(<ShareDialog project={project} onClose={() => {}} onChanged={() => {}} />);
    expect(await screen.findByText('bob@x.com')).toBeTruthy();
    expect(screen.getByText('Eve · eve@x.com')).toBeTruthy();
    expect(screen.getByText('share.status_pending')).toBeTruthy();
    expect(screen.getByText('share.status_accepted')).toBeTruthy();
    expect(screen.getByText('share.status_expired')).toBeTruthy();
  });

  it('invites an address with the chosen access and says it waits for acceptance', async () => {
    list.mockResolvedValue([]);
    create.mockResolvedValue(share({}));
    const onChanged = vi.fn();
    render(<ShareDialog project={project} onClose={() => {}} onChanged={onChanged} />);
    await screen.findByText('share.none');
    fireEvent.change(screen.getByPlaceholderText('share.email_placeholder'), { target: { value: ' Bob@X.com ' } });
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'EDITOR' } });
    list.mockResolvedValue([share({ role: 'EDITOR' })]);
    fireEvent.click(screen.getByText('share.invite_button'));
    await waitFor(() => expect(create).toHaveBeenCalledWith('p1', 'Bob@X.com', 'EDITOR'));
    expect(await screen.findByText('share.invite_sent:bob@x.com')).toBeTruthy();
    expect(onChanged).toHaveBeenCalled();
  });

  it('lets the owner confirm an account that accepted', async () => {
    list.mockResolvedValue([share({ status: 'AWAITING_OWNER', userName: 'Bob' })]);
    confirmFn.mockResolvedValue(share({ status: 'ACCEPTED', userName: 'Bob' }));
    const onChanged = vi.fn();
    render(<ShareDialog project={project} onClose={() => {}} onChanged={onChanged} />);
    expect(await screen.findByText('Bob · bob@x.com')).toBeTruthy();
    expect(screen.getByText('share.status_awaiting_owner')).toBeTruthy();
    fireEvent.click(screen.getByText('share.confirm'));
    await waitFor(() => expect(confirmFn).toHaveBeenCalledWith('p1', 's1'));
    expect(await screen.findByText('share.status_accepted')).toBeTruthy();
    expect(screen.queryByText('share.confirm')).toBeNull();
    expect(onChanged).toHaveBeenCalled();
  });

  it('offers no confirm button before the person accepts', async () => {
    list.mockResolvedValue([share({})]);
    render(<ShareDialog project={project} onClose={() => {}} onChanged={() => {}} />);
    await screen.findByText('bob@x.com');
    expect(screen.queryByText('share.confirm')).toBeNull();
  });

  it('removes a share only after the in-app confirmation; Escape closes the question, not the dialog', async () => {
    list.mockResolvedValue([share({})]);
    revoke.mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<MemoryRouter><ShareDialog project={project} onClose={onClose} onChanged={() => {}} /><ConfirmDialogHost /></MemoryRouter>);
    fireEvent.click(await screen.findByText('share.remove'));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('share.confirm_remove:bob@x.com');
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('share.remove'));
    fireEvent.click(await screen.findByText('common.ok'));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('p1', 's1'));
    await waitFor(() => expect(screen.queryByText('bob@x.com')).toBeNull());
  });
});
