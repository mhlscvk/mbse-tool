import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import tr from '../../i18n/tr.json';
import AiAssistant from './AiAssistant';

let chat: AbortSignal;
let statusCalls = 0;
beforeEach(async () => {
  await i18n.changeLanguage('tr');
  Element.prototype.scrollIntoView = vi.fn();
  statusCalls = 0;
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/ai/status')) { statusCalls++; return json({ freeTierAvailable: true, freeModel: 'x', used: 1, limit: 50, remaining: 49, periodEnd: '2027-02-01' }); }
    if (!url.endsWith('/ai/chat')) return json({ data: [] });
    chat = init!.signal!;
    return new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('event: text\ndata: {"chunk":"Yarım cevap"}\n\n'));
        chat.addEventListener('abort', () => c.error(chat.reason));
      },
    }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('stop button of the AI chat', () => {
  it('ends the request, keeps the text so far and shows no error', async () => {
    render(<MemoryRouter><AiAssistant {...{ projectId: 'p', fileId: 'f', fileContent: 'x', fileName: 'a.sysml', onClose: vi.fn() }} /></MemoryRouter>);
    const box = await screen.findByPlaceholderText(tr.ai.input_placeholder);
    fireEvent.change(box, { target: { value: 'soru' } });
    fireEvent.click(screen.getByTitle(tr.ai.send_title));
    await screen.findByText('Yarım cevap');
    const before = statusCalls;
    fireEvent.click(screen.getByTitle(tr.ai.stop_title));
    await screen.findByTitle(tr.ai.send_title);
    expect(chat.aborted).toBe(true);
    expect(screen.getByText('Yarım cevap')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(tr.ai.error_prefix.trim());
    await waitFor(() => expect(statusCalls).toBe(before + 1)); // the free message was used, as before
  });
});
