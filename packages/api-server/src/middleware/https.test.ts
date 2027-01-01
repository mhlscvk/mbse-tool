import { describe, expect, it, vi } from 'vitest';
import { requireHttps } from './https.js';

function call(appUrl: string | undefined, url = '/projects?a=1&b=%20x', proto = 'http') {
  const headers: Record<string, string> = { host: 'other.example', 'x-forwarded-proto': proto };
  const redirect = vi.fn(); const next = vi.fn();
  requireHttps(appUrl)({ url, get: (h: string) => headers[h] } as never, { redirect } as never, next);
  return { to: redirect.mock.calls[0]?.[0], next };
}

describe('requireHttps', () => {
  it('goes to the host of APP_URL, whatever host the request names; path and query stay', () => {
    expect(call('https://systemodel.example').to).toBe('https://systemodel.example/projects?a=1&b=%20x');
    expect(call('http://systemodel.example:8443/app/').to).toBe('https://systemodel.example:8443/projects?a=1&b=%20x');
    expect(call('https://systemodel.example', '//x.example/y').to).toBe('https://systemodel.example//x.example/y');
    expect(call('https://systemodel.example', 'http://x.example/y').to).toBe('https://systemodel.example/');
  });
  it.each([undefined, '', 'systemodel', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173', 'http://app.localhost'])(
    'keeps the host of the request when APP_URL is %s', (appUrl) => {
      expect(call(appUrl).to).toBe('https://other.example/projects?a=1&b=%20x');
    });
  it('lets an HTTPS request through', () => {
    const { to, next } = call('https://systemodel.example', '/', 'https');
    expect(to).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
  });
});
