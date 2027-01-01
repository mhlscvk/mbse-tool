import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import en from '../i18n/en.json';
import tr from '../i18n/tr.json';
import { MESSAGE_CODES } from '@systemodel/shared-types';
import { serverMessage } from './server-message';
import { api, ApiError } from '../services/api-client';
import { streamChat } from '../services/ai-client';

const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const refused = async () => { try { await api.projects.list(); } catch (e) { return e as ApiError; } throw new Error('not refused'); };
beforeAll(() => i18n.changeLanguage('tr'));
afterEach(async () => { vi.unstubAllGlobals(); await i18n.changeLanguage('tr'); });

describe('messages of the server in the language of the user', () => {
  it('every code has a text in both languages, with the same values in it', () => {
    const values = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
    expect(Object.keys(tr.errors.codes).sort()).toEqual([...MESSAGE_CODES].sort());
    expect(Object.keys(en.errors.codes).sort()).toEqual([...MESSAGE_CODES].sort());
    for (const code of MESSAGE_CODES) expect(values(tr.errors.codes[code]), code).toEqual(values(en.errors.codes[code]));
  });

  it('a known code is shown in Turkish and in English, with its values', async () => {
    answer(403, { error: 'Forbidden', message: 'Element is checked out by Ada', statusCode: 403, messageCode: 'element_held', messageParams: { name: 'Ada & <Co>' } });
    expect(await refused()).toMatchObject({ message: 'Bu elemanı Ada & <Co> almış.', translated: true, code: 'Forbidden', status: 403 });
    await i18n.changeLanguage('en');
    expect((await refused()).message).toBe('This element is checked out by Ada & <Co>.');
  });

  it.each([
    ['an unknown code', { error: 'Conflict', message: 'New refusal', messageCode: 'made_later' }],
    ['no code (an older server)', { error: 'Conflict', message: 'New refusal' }],
    ['a code that names a group of texts', { error: 'Conflict', message: 'New refusal', messageCode: '' }],
  ])('%s: the message of the server, as before', async (_name, body) => {
    answer(409, body);
    expect(await refused()).toMatchObject({ message: 'New refusal', translated: false });
  });

  it('an answer that is not JSON says what happened instead of a parse error', async () => {
    answer(429, 'Too many requests, please try again later.');
    expect((await refused()).message).toBe(tr.errors.RateLimited);
    answer(502, '<html>Bad Gateway</html>');
    expect((await refused()).message).toBe(tr.errors.Unavailable);
    answer(418, 'x');
    expect((await refused()).message).toBe('Request failed: 418');
  });

  it('an ended session says so; a wrong password does not', () => {
    expect(serverMessage({ message: 'Invalid or expired token' }, 401, true).text).toBe(tr.errors.Unauthorized);
    expect(serverMessage({ message: 'Invalid credentials', messageCode: 'login_failed' }, 401).text).toBe(tr.errors.codes.login_failed);
    expect(serverMessage({ message: 'Invalid credentials' }, 401).text).toBe('Invalid credentials');
  });

  it('a wrong field is named; a field we have no label for is not shown by its internal name', async () => {
    const short = { message: 'Validation failed', messageCode: 'field_too_short', messageParams: { field: 'newPassword', min: 8 } };
    expect(serverMessage(short, 400).text).toBe('Yeni parola: en az 8 karakter olmalı.');
    expect(serverMessage({ ...short, messageParams: { field: 'pageUrl', min: 8 } }, 400).text).toBe(tr.errors.codes.input_invalid);
    await i18n.changeLanguage('en');
    expect(serverMessage(short, 400).text).toBe('New password: must have at least 8 characters.');
  });

  it.each([
    ['no connection', new TypeError('Failed to fetch'), 'Network'],
    ['no answer in time', new DOMException('No answer in time', 'TimeoutError'), 'Timeout'],
  ] as const)('%s: said in both languages', async (_name, thrown, key) => {
    vi.stubGlobal('fetch', async () => { throw thrown; });
    expect(await refused()).toMatchObject({ message: tr.errors[key], status: 0, translated: true });
    await i18n.changeLanguage('en');
    expect((await refused()).message).toBe(en.errors[key]);
    expect(await streamChat({ provider: 'anthropic', messages: [] }).next()).toMatchObject({ value: { type: 'error', message: en.errors[key] } });
  });

  it('our own time limit is the one that says "in time"', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', (_url: string, { signal }: RequestInit) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))));
      const error = refused();
      await vi.advanceTimersByTimeAsync(30_000);
      expect((await error).message).toBe(tr.errors.Timeout);
    } finally { vi.useRealTimers(); }
  });

  it('a cancelled request and an error of our own code are not called a lost connection', async () => {
    const cancelled = new DOMException('cancelled', 'AbortError');
    vi.stubGlobal('fetch', async () => { throw cancelled; });
    expect(await refused()).toBe(cancelled);
    answer(200, null); // `json.data` of null: our TypeError
    expect(await refused()).toMatchObject({ name: 'TypeError' });
    expect((await refused()).message).not.toBe(tr.errors.Network);
  });

  it('the chat says so when the connection breaks in the middle of an answer', async () => {
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ pull(c) { c.error(new TypeError('network error')); } })));
    expect(await streamChat({ provider: 'anthropic', messages: [] }).next()).toMatchObject({ value: { type: 'error', message: tr.errors.Network } });
  });
});
