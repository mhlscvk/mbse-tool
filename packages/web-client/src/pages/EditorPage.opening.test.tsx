import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('../services/diagram-client.js', () => ({
  diagramClient: { connect: vi.fn(), disconnect: vi.fn(), onModel: () => () => {}, onError: () => () => {}, onClear: () => () => {}, sendText: vi.fn(), setContext: vi.fn() },
}));
vi.mock('../components/Editor/MonacoEditor.js', async () => {
  const R = await import('react');
  return { default: R.forwardRef((p: { value: string }, _ref: React.Ref<unknown>) => <output>{p.value}</output>) };
});
vi.mock('../components/Diagram/DiagramViewer.js', () => ({ default: () => null }));
vi.mock('../components/Diagram/ElementPanel.js', () => ({ default: () => null }));

import { useAuthStore } from '../store/auth';
import EditorPage from './EditorPage';

/** api-server's rate-limit.test.ts sends this same list against the real limits: change them together. */
const OPENING = [
  '/api/projects/p1', '/api/projects/p1/files', '/api/projects/p1/files/f1', '/api/projects/p1/files/f1/part-numbers', '/api/projects/p1/files/context/f1',
  '/api/projects/p1/files/f1/sse-token', '/api/projects/p1/files/f1/events', '/api/projects/p1/element-locks/files/f1/locks', '/api/notifications/summary',
];
const asked: string[] = [];
const answers: Record<string, unknown> = {
  '/api/projects/p1': { id: 'p1', name: 'P', projectType: 'USER' },
  '/api/projects/p1/files/f1': { id: 'f1', name: 'f1.sysml', content: 'package f1 {}', version: 'v', size: 1, updatedAt: '' },
  '/api/projects/p1/files/f1/part-numbers': { applies: false, unchecked: null, issues: [] },
  '/api/notifications/summary': { notifications: [], unread: 0 },
};
beforeEach(() => {
  asked.length = 0;
  sessionStorage.clear();
  useAuthStore.setState({ token: 't', user: { id: 'u1', email: 'u@x.com', name: 'U', role: 'EDITOR' } as never });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(url.endsWith('sse-token') ? { token: 'k' } : { data: answers[url] ?? [] }), { status: 200 });
  }));
  vi.stubGlobal('EventSource', class { constructor(url: string) { asked.push(url.split('?')[0]); } close() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('opening a file asks for nothing twice', async () => {
  render(
    <MemoryRouter initialEntries={['/projects/p1/files/f1']}>
      <Routes><Route path="/projects/:projectId/files/:fileId" element={<EditorPage />} /></Routes>
    </MemoryRouter>,
  );
  await screen.findByText('package f1 {}');
  await vi.waitFor(() => expect([...asked].sort()).toEqual([...OPENING].sort()));
});
