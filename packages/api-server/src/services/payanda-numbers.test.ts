import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { issuePartNumber } from './payanda-numbers.js';

const fetchMock = vi.fn();
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => vi.unstubAllGlobals());

describe('issuePartNumber', () => {
  it('asks Payanda for a number in the user\'s name', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ part_number: 'PYD-482913' }), { status: 200 }));
    expect(await issuePartNumber('a@example.com')).toEqual({ status: 'ok', partNumber: 'PYD-482913' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/internal\/part-numbers\/issue$/);
    expect(JSON.parse(init.body)).toEqual({ user: 'a@example.com' });
  });

  it('is unavailable, never throws, when Payanda is down, old or answers badly', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect((await issuePartNumber('a@example.com')).status).toBe('unavailable');
    fetchMock.mockResolvedValueOnce(new Response('not found', { status: 404 }));
    expect((await issuePartNumber('a@example.com')).status).toBe('unavailable');
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ part_number: 'bad number' }), { status: 200 }));
    expect((await issuePartNumber('a@example.com')).status).toBe('unavailable');
    fetchMock.mockResolvedValueOnce(new Response('{', { status: 200 }));
    expect((await issuePartNumber('a@example.com')).status).toBe('unavailable');
  });
});
