import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const project = (id: string, name: string, children: unknown[] = []) => ({ id, name, projectType: 'USER', ownerId: 'u1', depth: 0, children });
const h = vi.hoisted(() => ({
  files: null as unknown as (id: string) => Promise<unknown>,
  members: null as unknown as (id: string) => Promise<unknown>,
}));
vi.mock('../services/api-client.js', () => ({
  api: {
    projects: { list: async () => [project('p1', 'Birinci', [project('p3', 'Alt')]), project('p2', 'Ikinci')], download: (id: string) => `/api/projects/${id}/download` },
    files: { list: (id: string) => h.files(id), download: (p: string, f: string) => `/api/projects/${p}/files/${f}/download` },
    projectShares: { invitations: async () => [], awaitingConfirmation: async () => [] },
    startups: {
      list: async () => [{ id: 's1', name: 'Kurum1', slug: 'k1' }, { id: 's2', name: 'Kurum2', slug: 'k2' }],
      members: { list: (id: string) => h.members(id) }, invitations: { list: async () => [] },
    },
    users: { getFeatureFlags: async () => ({}) },
  },
}));
vi.mock('react-i18next', async (original) => {
  const t = (k: string) => k;
  return { ...(await original<object>()), useTranslation: () => ({ t }) };
});
vi.mock('../components/Layout/Header.js', () => ({ default: () => null }));
vi.mock('./lazy-pages.js', () => ({ loadEditor: async () => {}, preloadEditorWhenIdle: () => undefined }));

import ProjectsPage from './ProjectsPage';
import SettingsPage from './SettingsPage';
import { useAuthStore } from '../store/auth';

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }
const settle = (run: () => void = () => {}) => act(async () => { run(); });
const open = async (page: React.ReactElement) => { render(<MemoryRouter>{page}<Where /></MemoryRouter>); await settle(); };
const held = () => {
  const answers: Record<string, (v: unknown) => void> = {};
  return { answers, ask: (id: string) => new Promise<unknown>((r) => { answers[id] = r; }) };
};
const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

beforeEach(() => {
  h.files = async (id) => [{ id: `f-${id}`, name: `${id}.sysml`, size: 1 }];
  useAuthStore.setState({ token: 't', user: { id: 'u1', email: 'u@x.com', name: 'U', role: 'admin' } as never });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a late answer does not replace the newer one', () => {
  it('files of the project selected before', async () => {
    const { answers, ask } = held();
    h.files = ask;
    await open(<ProjectsPage />);
    await settle(() => { fireEvent.click(screen.getByText('Birinci')); });
    await settle(() => { fireEvent.click(screen.getByText('Ikinci')); });
    await settle(() => answers.p2([{ id: 'b', name: 'ikinci.sysml', size: 1 }]));
    await settle(() => answers.p1([{ id: 'a', name: 'birinci.sysml', size: 1 }]));
    expect(screen.getByText('ikinci.sysml')).toBeInTheDocument();
    expect(screen.queryByText('birinci.sysml')).toBeNull();
  });

  it('members of the enterprise selected before', async () => {
    const { answers, ask } = held();
    h.members = ask;
    await open(<SettingsPage />);
    await settle(() => { fireEvent.click(screen.getByText('settings.tab_enterprises')); });
    await settle(() => { fireEvent.click(screen.getByText('Kurum1')); });
    await settle(() => { fireEvent.click(screen.getByText('Kurum2')); });
    const member = (name: string) => [{ id: name, userId: name, role: 'STARTUP_USER', user: { name, email: `${name}@x.com` } }];
    await settle(() => answers.s2(member('Ikincinin')));
    await settle(() => answers.s1(member('Birincinin')));
    expect(screen.getByText('Ikincinin')).toBeInTheDocument();
    expect(screen.queryByText('Birincinin')).toBeNull();
  });
});
