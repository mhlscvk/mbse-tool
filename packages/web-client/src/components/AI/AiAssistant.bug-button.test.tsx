import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import AiAssistant from './AiAssistant';

const moved = (name: string) => document.documentElement.style.getPropertyValue(name);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the bug report button while the AI panel is open', () => {
  it.each([['wide', false, '--bug-button-right', '336px'], ['phone', true, '--bug-button-bottom', '140px']] as const)('%s: moves off the send button, and back when the panel closes', async (_name, phone, property, place) => {
    vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url.endsWith('/ai/status')
      ? { freeTierAvailable: true, freeModel: 'x', used: 1, limit: 50, remaining: 49, periodEnd: '2027-02-01' } : { data: [] })));
    Element.prototype.scrollIntoView = vi.fn();
    let panel!: ReturnType<typeof render>;
    await act(async () => { panel = render(<MemoryRouter><AiAssistant projectId="p" fileId="f" fileContent="x" fileName="a.sysml" onClose={vi.fn()} /></MemoryRouter>); });
    expect(moved(property)).toBe(place);
    panel.unmount();
    expect(moved(property)).toBe('');
  });
});
