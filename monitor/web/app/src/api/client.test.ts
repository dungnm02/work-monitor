import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function stubFetch(reply: () => Response) {
  const fetchMock = vi.fn<Fetch>(() => Promise.resolve(reply()));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function loadClient() {
  // The token is read once per module instance, so each test loads a fresh copy.
  vi.resetModules();
  return import('./client');
}

describe('api client', () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="wm-token" content="tok123">';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.head.innerHTML = '';
  });

  it('sends the token from the meta tag on GET and POST', async () => {
    const fetchMock = stubFetch(
      () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const { getJson, postJson } = await loadClient();

    await getJson('/api/state');
    await postJson('/api/move', { key: 'ABC-1', column: 'doing' });

    const [getUrl, getInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(getUrl).toBe('/api/state');
    expect(new Headers(getInit.headers).get('x-wm-token')).toBe('tok123');

    const [postUrl, postInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(postUrl).toBe('/api/move');
    expect(postInit.method).toBe('POST');
    expect(new Headers(postInit.headers).get('x-wm-token')).toBe('tok123');
    expect(new Headers(postInit.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(postInit.body as string)).toEqual({ key: 'ABC-1', column: 'doing' });
  });

  it('maps a non-2xx JSON reply to ApiError with the server reason', async () => {
    stubFetch(
      () =>
        new Response(JSON.stringify({ ok: false, reason: 'Đã đủ 2 slot' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const { postJson, ApiError } = await loadClient();

    const error = await postJson('/api/move', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, reason: 'Đã đủ 2 slot' });
  });

  it('uses a plain-text body as the reason when the reply is not JSON', async () => {
    stubFetch(() => new Response('Không có file này', { status: 404 }));
    const { getText, ApiError } = await loadClient();

    const error = await getText('/api/doc?key=A&file=x.md').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, reason: 'Không có file này' });
  });

  it('getText returns the body as text', async () => {
    stubFetch(() => new Response('# hello', { status: 200 }));
    const { getText } = await loadClient();
    expect(await getText('/api/log?key=A')).toBe('# hello');
  });
});
