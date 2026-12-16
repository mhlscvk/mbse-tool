import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Project, ProjectShare } from '@systemodel/shared-types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o?.email ? `${k}:${o.email}` : k) }),
}));
const list = vi.fn();
const create = vi.fn();
const revoke = vi.fn();
vi.mock('../../services/api-client.js', () => ({
  api: { projects: { shares: { list: (...a: unknown[]) => list(...a), create: (...a: unknown[]) => create(...a), updateRole: vi.fn(), revoke: (...a: unknown[]) => revoke(...a) } } },
}));

import ShareDialog from './ShareDialog';

const project = { id: 'p1', name: 'Perde' } as Project;
const share = (over: Partial<ProjectShare>): ProjectShare => ({
  id: 's1', email: 'bob@x.com', role: 'VIEWER', status: 'PENDING', expired: false,
  createdAt: '2026-12-16T00:00:00Z', acceptedAt: null, userName: null, ...over,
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

  it('removes a share after confirmation', async () => {
    list.mockResolvedValue([share({})]);
    revoke.mockResolvedValue(undefined);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ShareDialog project={project} onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByText('share.remove'));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('p1', 's1'));
    await waitFor(() => expect(screen.queryByText('bob@x.com')).toBeNull());
  });
});
