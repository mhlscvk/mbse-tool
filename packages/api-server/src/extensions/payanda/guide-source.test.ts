import { afterEach, describe, expect, it, vi } from 'vitest';
import { PAYANDA_GUIDE } from './guide.js';
import { payandaGuide, refreshPayandaGuide, resetPayandaGuide } from './guide-source.js';

const text = `# Modeling for Payanda (plm)\n\n${'kural '.repeat(60)}`;
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetPayandaGuide();
});

describe('the guide Payanda serves', () => {
  it('gives the fallback until Payanda answers, then Payanda\'s text', async () => {
    expect(payandaGuide()).toBe(PAYANDA_GUIDE);
    vi.stubGlobal('fetch', answer({ kilavuz: text.replace(/\n/g, '\r\n') }));
    expect(await refreshPayandaGuide()).toBe(true);
    expect(payandaGuide()).toBe(text);
  });

  it('keeps the last good text when Payanda is down or answers something unusable', async () => {
    vi.stubGlobal('fetch', answer({ kilavuz: text }));
    await refreshPayandaGuide();
    for (const bad of [answer({}, 401), answer({ kilavuz: 'short' }), answer({ kilavuz: `# ${'x'.repeat(40_000)}` }),
      answer({ kilavuz: 5 }), vi.fn(async () => { throw new Error('ECONNREFUSED'); })]) {
      vi.stubGlobal('fetch', bad);
      expect(await refreshPayandaGuide()).toBe(false);
      expect(payandaGuide()).toBe(text);
    }
  });

  it('PAYANDA_GUIDE_REMOTE=off returns to the fallback and asks nobody', async () => {
    vi.stubGlobal('fetch', answer({ kilavuz: text }));
    await refreshPayandaGuide();
    vi.stubEnv('PAYANDA_GUIDE_REMOTE', 'off');
    const fetch = answer({ kilavuz: text });
    vi.stubGlobal('fetch', fetch);
    expect(await refreshPayandaGuide()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(payandaGuide()).toBe(PAYANDA_GUIDE);
  });
});
