import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const createFromPlan = vi.fn();
const other = vi.fn();
vi.mock('react-i18next', async (original) => {
  const t = (k: string, o?: { name?: string }) => (o?.name ? `${k}:${o.name}` : k);
  return { ...(await original<object>()), useTranslation: () => ({ t }) };
});
vi.mock('../services/api-client.js', () => ({
  api: {
    projects: {
      createFromPlan: (...a: unknown[]) => createFromPlan(...a),
      list: async () => [{ id: 'p1', name: 'Kapı Zili', projectType: 'USER', ownerId: 'u1', depth: 0 }],
      create: (...a: unknown[]) => other(...a),
    },
    files: { list: async () => [{ id: 'f1', name: 'M.sysml', size: 1 }] },
    startups: { list: async () => [] },
    projectShares: { invitations: async () => [], awaitingConfirmation: async () => [] },
  },
}));
vi.mock('../components/Layout/Header.js', () => ({ default: () => null }));

import NewPlanProjectPage from './NewPlanProjectPage';
import ProjectsPage from './ProjectsPage';
import { useAuthStore } from '../store/auth';

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}{l.state ? JSON.stringify(l.state) : ''}</output>;
}
const where = () => screen.getByTestId('where').textContent;
const LINK = '/projects/new?name=Kap%C4%B1%20%3Cb%3EZili&plan_draft=pd-1';
const open = async (url = LINK) => {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/projects/new" element={<NewPlanProjectPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="*" element={null} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
  await act(async () => {});
};
const name = () => screen.getByLabelText<HTMLInputElement>('plan_project.name');
const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'plan_project.create' });

beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.setState({ token: 't', user: { id: 'u1', email: 'u@x.com', name: 'U', role: 'EDITOR' } as never });
});
afterEach(cleanup);

describe('new project from a plan link', () => {
  it('opening the link and cancelling create nothing; the name is plain text', async () => {
    await open();
    expect(name().value).toBe('Kapı <b>Zili');
    expect(screen.getByText('pd-1')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByText('common.cancel')); });
    expect(where()).toBe('/projects');
    expect(createFromPlan).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
  });

  it.each([[true, 'plan_project.created'], [false, 'plan_project.existing']])(
    'sends one request for a double click and opens the project (created: %s)', async (created, notice) => {
      createFromPlan.mockResolvedValue({ id: 'p1', created });
      await open();
      fireEvent.change(name(), { target: { value: '  Yeni ad ' } });
      await act(async () => { fireEvent.click(button()); fireEvent.click(button()); });
      expect(createFromPlan.mock.calls).toEqual([['Yeni ad', 'pd-1']]);
      expect(await screen.findByText(`${notice}:Kapı Zili`)).toHaveAttribute('role', 'status');
      expect(screen.getByText('M.sysml')).toBeInTheDocument();
      expect(where()).toBe('/projects'); // the state is used once: a reload does not announce it again
    });

  it('needs a name', async () => {
    await open('/projects/new?plan_draft=pd-1');
    expect(button()).toBeDisabled();
    fireEvent.change(name(), { target: { value: '   ' } });
    expect(button()).toBeDisabled();
  });

  it('shows a failure and lets the user try again', async () => {
    createFromPlan.mockRejectedValueOnce(new Error('kapalı'));
    await open();
    await act(async () => { fireEvent.click(button()); });
    expect(screen.getByRole('alert')).toHaveTextContent('kapalı');
    createFromPlan.mockResolvedValue({ id: 'p1', created: true });
    await act(async () => { fireEvent.click(button()); });
    expect(where()).toBe('/projects');
  });

  it.each(['/projects/new', '/projects/new?name=A', '/projects/new?name=A&plan_draft=a%2Fb'])('offers no creation for %s', async (url) => {
    await open(url);
    expect(screen.getByRole('alert')).toHaveTextContent('plan_project.bad_link');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('signed out: goes to sign in and brings back the same form', async () => {
    useAuthStore.setState({ token: null, user: null });
    await open();
    const [path, query] = where()!.split('?');
    expect(path).toBe('/login');
    expect(new URLSearchParams(query).get('next')).toBe(LINK);
  });
});
