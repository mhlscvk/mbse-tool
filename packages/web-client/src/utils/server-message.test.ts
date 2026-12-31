import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import en from '../i18n/en.json';
import tr from '../i18n/tr.json';
import { MESSAGE_CODES } from '@systemodel/shared-types';
import { serverMessage } from './server-message';
import { api, ApiError } from '../services/api-client';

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
});
