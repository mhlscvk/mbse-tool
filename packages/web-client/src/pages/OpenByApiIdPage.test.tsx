import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const byApiId = vi.fn();
const get = vi.fn();
const login = vi.fn();
vi.mock('../services/api-client.js', async (original) => ({
  ...(await original<object>()),
  api: {
    auth: { login: (...a: unknown[]) => login(...a) },
    projects: {
      byApiId: (...a: unknown[]) => byApiId(...a), get: (...a: unknown[]) => get(...a),
      list: async () => [{ id: 'p1', name: 'Kapı Zili', projectType: 'USER', ownerId: 'u1', depth: 0 }],
    },
    files: { list: async (id: string) => [{ id: 'f1', name: `${id}-dosya.sysml`, size: 1 }] },
    startups: { list: async () => [] },
    projectShares: { invitations: async () => [], awaitingConfirmation: async () => [] },
  },
}));
vi.mock('../components/Layout/Header.js', () => ({ default: () => null }));

import i18n from '../i18n';
import en from '../i18n/en.json';
import tr from '../i18n/tr.json';
import { ApiError } from '../services/api-client';
import { useAuthStore } from '../store/auth';
import LoginPage from './LoginPage';
import OpenByApiIdPage from './OpenByApiIdPage';
import ProjectsPage from './ProjectsPage';

const ADDRESS = '/projects/by-api-id/0b0e7b9a-1111-5222-8333-444455556666';
const user = { id: 'u1', email: 'u@x.com', name: 'U', role: 'EDITOR' };
function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
const where = () => screen.getByTestId('where').textContent;
const open = async (url = ADDRESS) => {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/by-api-id/:apiId" element={<OpenByApiIdPage />} />
        <Route path="*" element={null} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
  await act(async () => {});
};

beforeEach(async () => {
  vi.resetAllMocks();
  await i18n.changeLanguage('tr');
  useAuthStore.setState({ token: 't', user: user as never });
});
afterEach(cleanup);

describe('permanent address of a project', () => {
  it('opens the main file', async () => {
    byApiId.mockResolvedValue({ projectId: 'p1', fileId: 'f1' });
    await open();
    expect(byApiId).toHaveBeenCalledWith(ADDRESS.split('/').pop());
    expect(where()).toBe('/projects/p1/files/f1');
  });

  it('without a main file the projects page comes with the project selected', async () => {
    byApiId.mockResolvedValue({ projectId: 'p1', fileId: null });
    await open();
    expect(where()).toBe('/projects');
    expect(await screen.findByText('p1-dosya.sysml')).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('a project outside the user\'s own list (admin) is selected too', async () => {
    byApiId.mockResolvedValue({ projectId: 'p9', fileId: null });
    get.mockResolvedValue({ id: 'p9', name: 'Başkasının', projectType: 'USER', ownerId: 'u9', depth: 0 });
    await open();
    expect(await screen.findByText('p9-dosya.sysml')).toBeInTheDocument();
  });

  it.each([['tr', tr], ['en', en]])('says so when there is nothing to open (%s)', async (lang, texts) => {
    await i18n.changeLanguage(lang);
    byApiId.mockRejectedValue(new ApiError('NotFound', 'x', 404));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent(texts.project_address.not_found);
    expect(screen.queryByText(texts.project_address.retry)).toBeNull();
    fireEvent.click(screen.getByText(texts.project_address.to_projects));
    expect(where()).toBe('/projects');
  });

  it('another failure can be tried again', async () => {
    byApiId.mockRejectedValueOnce(new ApiError('Network', 'Sunucuya ulaşılamadı', 0)).mockResolvedValue({ projectId: 'p1', fileId: 'f1' });
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent('Sunucuya ulaşılamadı');
    await act(async () => { fireEvent.click(screen.getByText(tr.project_address.retry)); });
    expect(where()).toBe('/projects/p1/files/f1');
  });

  it('signed out: asks nothing, and comes back to the address after signing in', async () => {
    useAuthStore.setState({ token: null, user: null });
    byApiId.mockResolvedValue({ projectId: 'p1', fileId: 'f1' });
    login.mockResolvedValue({ accessToken: 't', user });
    await open();
    expect(where()).toBe(`/login?next=${encodeURIComponent(ADDRESS)}`);
    expect(byApiId).not.toHaveBeenCalled();
    fireEvent.change(document.querySelector('input[type=email]')!, { target: { value: 'u@x.com' } });
    fireEvent.change(document.querySelector('input[type=password]')!, { target: { value: 'uydurma-1' } });
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });
    expect(where()).toBe('/projects/p1/files/f1');
  });

  it('a sign-in link to another site leads to the projects page', async () => {
    useAuthStore.setState({ token: null, user: null });
    login.mockResolvedValue({ accessToken: 't', user });
    await open('/login?next=https%3A%2F%2Fbaska.test%2Fprojects%2Fby-api-id%2Fx');
    fireEvent.change(document.querySelector('input[type=email]')!, { target: { value: 'u@x.com' } });
    fireEvent.change(document.querySelector('input[type=password]')!, { target: { value: 'uydurma-1' } });
    await act(async () => { fireEvent.submit(document.querySelector('form')!); });
    expect(where()).toBe('/projects');
  });
});
