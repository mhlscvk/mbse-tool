import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getLibraryElement, LibraryUnavailable, _resetLibraryCacheForTests } from './sysml-library.js';

const KG = 'bb1d79c2-1306-5b35-a807-93e46fc3431c';
const kg = { '@id': KG, '@type': 'AttributeUsage', declaredName: 'kilogram', declaredShortName: 'kg', qualifiedName: 'SI::kilogram' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  _resetLibraryCacheForTests();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  process.env.SYSML_PILOT_URL = 'http://pilot.test';
  process.env.INTERNAL_API_TOKEN = 'internal-test-value';
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.SYSML_PILOT_URL;
  delete process.env.INTERNAL_API_TOKEN;
});

describe('getLibraryElement', () => {
  it('asks the pilot for the id (lower-cased) with the internal token', async () => {
    fetchMock.mockImplementation(async () => reply({ pilotVersion: '0.63.1', elements: [kg], missing: [] }));
    await expect(getLibraryElement(KG.toUpperCase())).resolves.toEqual(kg);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://pilot.test/library/elements');
    expect(JSON.parse(init.body)).toEqual({ ids: [KG] });
    expect(init.headers['x-internal-token']).toBe('internal-test-value');
  });

  it('caches found elements', async () => {
    fetchMock.mockImplementation(async () => reply({ pilotVersion: '0.63.1', elements: [kg], missing: [] }));
    await getLibraryElement(KG);
    await getLibraryElement(KG);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns null for a non-library id and does not cache the miss', async () => {
    fetchMock.mockImplementation(async () => reply({ pilotVersion: '0.63.1', elements: [], missing: [KG] }));
    await expect(getLibraryElement(KG)).resolves.toBeNull();
    await getLibraryElement(KG);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a new pilot version empties the cache', async () => {
    const other = '9cd0e404-efee-50e5-a59b-681065bd188c';
    fetchMock.mockResolvedValueOnce(reply({ pilotVersion: '0.63.1', elements: [kg] }));
    await getLibraryElement(KG);
    fetchMock.mockResolvedValueOnce(reply({ pilotVersion: '0.64.0', elements: [{ '@id': other, '@type': 'AttributeDefinition' }] }));
    await getLibraryElement(other);
    fetchMock.mockResolvedValueOnce(reply({ pilotVersion: '0.64.0', elements: [kg] }));
    await getLibraryElement(KG);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('pilot down, loading (503) or invalid answer -> LibraryUnavailable', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(getLibraryElement(KG)).rejects.toBeInstanceOf(LibraryUnavailable);
    fetchMock.mockResolvedValueOnce(reply({ error: 'Pilot is loading' }, 503));
    await expect(getLibraryElement(KG)).rejects.toBeInstanceOf(LibraryUnavailable);
    fetchMock.mockResolvedValueOnce(new Response('not json', { status: 200 }));
    await expect(getLibraryElement(KG)).rejects.toBeInstanceOf(LibraryUnavailable);
  });

  it('ignores an element whose @id does not match the request', async () => {
    fetchMock.mockImplementation(async () => reply({ pilotVersion: '0.63.1', elements: [{ ...kg, '@id': '00000000-0000-5000-8000-000000000000' }] }));
    await expect(getLibraryElement(KG)).resolves.toBeNull();
  });
});
