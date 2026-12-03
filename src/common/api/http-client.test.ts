import { describe, expect, it, vi } from 'vitest';
import { fileResponse, headersOf, mockApi } from '../../testing/mock-api.ts';
import {
  apiBlob,
  apiRequest,
  apiStream,
  onSessionExpired,
} from './http-client.ts';
import { tokenStorage } from './token-storage.ts';

const unauthorized = { status: 401, body: { detail: 'Unauthorized' } };

describe('apiRequest', () => {
  it.each([
    'https://example.com/api/things',
    '//example.com/api/things',
    '/api/../outside',
    '/api/%2e%2e/outside',
    '/api/\\example.com',
    '/api/\tthings',
  ])('rejects an unsafe API path before making a request: %s', async (path) => {
    tokenStorage.set({ access: 'a1' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest(path)).rejects.toThrow('Invalid API path.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('also rejects unsafe paths for streams, files, and uploads', async () => {
    const fetchMock = vi.fn();
    const xhrMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('XMLHttpRequest', xhrMock);

    await expect(apiBlob('//example.com/file')).rejects.toThrow(
      'Invalid API path.',
    );
    await expect(
      apiStream('//example.com/stream', {}, new AbortController().signal),
    ).rejects.toThrow('Invalid API path.');
    await expect(
      apiRequest('//example.com/upload', {
        method: 'POST',
        onUploadProgress: () => {},
      }),
    ).rejects.toThrow('Invalid API path.');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(xhrMock).not.toHaveBeenCalled();
  });

  it('allows same-origin API paths with query parameters', async () => {
    const fetchMock = mockApi({
      'GET /api/things?search=leave': { status: 200, body: [1] },
    });

    await expect(apiRequest('/api/things?search=leave')).resolves.toEqual([1]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('sends the access token', async () => {
    tokenStorage.set({ access: 'a1', refresh: 'r1' });
    const fetchMock = mockApi({
      'GET /api/things': { status: 200, body: [1] },
    });

    await expect(apiRequest('/api/things')).resolves.toEqual([1]);
    expect(headersOf(fetchMock, 0).Authorization).toBe('Bearer a1');
  });

  it('leaves the token off public requests', async () => {
    tokenStorage.set({ access: 'a1', refresh: 'r1' });
    const fetchMock = mockApi({
      'POST /api/public': { status: 200, body: {} },
    });

    await apiRequest('/api/public', { method: 'POST', body: {}, auth: false });
    expect(headersOf(fetchMock, 0).Authorization).toBeUndefined();
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    tokenStorage.set({ access: 'old', refresh: 'r1' });
    const fetchMock = mockApi({
      'GET /api/things': (init) =>
        (init.headers as Record<string, string>).Authorization === 'Bearer new'
          ? { status: 200, body: 'ok' }
          : unauthorized,
      'POST /api/auth/refresh': { status: 200, body: { access: 'new' } },
    });

    await expect(apiRequest('/api/things')).resolves.toBe('ok');
    expect(tokenStorage.getAccess()).toBe('new');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('shares one refresh between requests that fail together', async () => {
    tokenStorage.set({ access: 'old', refresh: 'r1' });
    const fetchMock = mockApi({
      'GET /api/things': (init) =>
        (init.headers as Record<string, string>).Authorization === 'Bearer new'
          ? { status: 200, body: 'ok' }
          : unauthorized,
      'POST /api/auth/refresh': { status: 200, body: { access: 'new' } },
    });

    await Promise.all([apiRequest('/api/things'), apiRequest('/api/things')]);
    const refreshCalls = fetchMock.mock.calls.filter(
      ([url]) => url === '/api/auth/refresh',
    );
    expect(refreshCalls).toHaveLength(1);
  });

  it('ends the session when the refresh token is rejected', async () => {
    tokenStorage.set({ access: 'old', refresh: 'r1' });
    mockApi({
      'GET /api/things': unauthorized,
      'POST /api/auth/refresh': unauthorized,
    });
    const expired = vi.fn();
    const stopListening = onSessionExpired(expired);

    await expect(apiRequest('/api/things')).rejects.toMatchObject({
      status: 401,
    });
    expect(expired).toHaveBeenCalledOnce();
    expect(tokenStorage.getRefresh()).toBeNull();
    stopListening();
  });

  it('ends the session if the retried request is still unauthorized', async () => {
    tokenStorage.set({ access: 'old', refresh: 'r1' });
    const fetchMock = mockApi({
      'GET /api/things': unauthorized,
      'POST /api/auth/refresh': { status: 200, body: { access: 'new' } },
    });
    const expired = vi.fn();
    const stopListening = onSessionExpired(expired);

    await expect(apiRequest('/api/things')).rejects.toMatchObject({
      status: 401,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(expired).toHaveBeenCalledOnce();
    expect(tokenStorage.getRefresh()).toBeNull();
    stopListening();
  });

  it('ends the session without attempting refresh when no refresh token exists', async () => {
    tokenStorage.set({ access: 'old' });
    const fetchMock = mockApi({ 'GET /api/things': unauthorized });
    const expired = vi.fn();
    const stopListening = onSessionExpired(expired);

    await expect(apiRequest('/api/things')).rejects.toMatchObject({
      status: 401,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(expired).toHaveBeenCalledOnce();
    expect(tokenStorage.getAccess()).toBeNull();
    stopListening();
  });

  it('uses the API detail as the error message', async () => {
    mockApi({
      'GET /api/admin': { status: 403, body: { detail: 'Admins only.' } },
    });
    await expect(apiRequest('/api/admin')).rejects.toMatchObject({
      status: 403,
      message: 'Admins only.',
    });
  });

  it('uses status 0 when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await expect(apiRequest('/api/things')).rejects.toMatchObject({
      status: 0,
    });
  });

  it('preserves cancellation as an abort instead of a network error', async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('aborted')));

    await expect(
      apiRequest('/api/things', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('uses the HTTP status when the response is not JSON', async () => {
    mockApi({
      'GET /api/things': () =>
        new Response('Gateway error', {
          status: 502,
          statusText: 'Bad Gateway',
        }),
    });

    await expect(apiRequest('/api/things')).rejects.toMatchObject({
      status: 502,
      message: 'Bad Gateway',
    });
  });

  it('provides a fallback message for an empty error response', async () => {
    mockApi({ 'GET /api/things': () => new Response(null, { status: 500 }) });

    await expect(apiRequest('/api/things')).rejects.toMatchObject({
      status: 500,
      message: 'Request failed.',
    });
  });

  it('reports an error when a streaming response has no body', async () => {
    mockApi({
      'POST /api/ask/stream': () => new Response(null, { status: 200 }),
    });

    await expect(
      apiStream('/api/ask/stream', {}, new AbortController().signal),
    ).rejects.toThrow('Could not read the response.');
  });

  it('ends the session if the refresh request cannot reach the server', async () => {
    tokenStorage.set({ access: 'old', refresh: 'r1' });
    mockApi({ 'GET /api/things': unauthorized });
    const expired = vi.fn();
    const stopListening = onSessionExpired(expired);

    await expect(apiRequest('/api/things')).rejects.toMatchObject({
      status: 401,
    });
    expect(expired).toHaveBeenCalledOnce();
    expect(tokenStorage.getRefresh()).toBeNull();
    stopListening();
  });
});

describe('apiRequest with upload progress', () => {
  function upload(onUploadProgress: (percent: number) => void) {
    return apiRequest('/api/files', {
      method: 'POST',
      body: new FormData(),
      onUploadProgress,
    });
  }

  it('reports progress and returns the reply', async () => {
    tokenStorage.set({ access: 'a1', refresh: 'r1' });
    const fetchMock = mockApi({
      'POST /api/files': { status: 201, body: { id: 7 } },
    });
    const progress: number[] = [];

    await expect(upload((percent) => progress.push(percent))).resolves.toEqual({
      id: 7,
    });
    expect(progress).toEqual([50, 100]);
    expect(headersOf(fetchMock, 0).Authorization).toBe('Bearer a1');
    expect(headersOf(fetchMock, 0)['Content-Type']).toBeUndefined();
  });

  it('uses the API detail as the error message', async () => {
    mockApi({
      'POST /api/files': { status: 413, body: { detail: 'Too big.' } },
    });
    await expect(upload(() => {})).rejects.toMatchObject({
      status: 413,
      message: 'Too big.',
    });
  });

  it('refreshes once on 401 and sends the upload again', async () => {
    tokenStorage.set({ access: 'old', refresh: 'r1' });
    const fetchMock = mockApi({
      'POST /api/files': (init) =>
        (init.headers as Record<string, string>).Authorization === 'Bearer new'
          ? { status: 201, body: 'ok' }
          : unauthorized,
      'POST /api/auth/refresh': { status: 200, body: { access: 'new' } },
    });

    await expect(upload(() => {})).resolves.toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('uses status 0 when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await expect(upload(() => {})).rejects.toMatchObject({ status: 0 });
  });
});

describe('apiBlob', () => {
  const pdf = 'application/pdf';

  it('returns the file with its type and sends the token', async () => {
    tokenStorage.set({ access: 'a1', refresh: 'r1' });
    const fetchMock = mockApi({
      'GET /api/files/1': () => fileResponse('%PDF-1.7', pdf),
    });

    const file = await apiBlob('/api/files/1');

    expect(file.type).toBe(pdf);
    expect(await file.text()).toBe('%PDF-1.7');
    expect(headersOf(fetchMock, 0).Authorization).toBe('Bearer a1');
    expect(headersOf(fetchMock, 0).Accept).toBe('*/*');
  });

  it('refreshes once on 401 and gets the file again', async () => {
    tokenStorage.set({ access: 'old', refresh: 'r1' });
    const fetchMock = mockApi({
      'GET /api/files/1': (init) =>
        (init.headers as Record<string, string>).Authorization === 'Bearer new'
          ? fileResponse('%PDF-1.7', pdf)
          : unauthorized,
      'POST /api/auth/refresh': { status: 200, body: { access: 'new' } },
    });

    const file = await apiBlob('/api/files/1');

    expect(await file.text()).toBe('%PDF-1.7');
    expect(tokenStorage.getAccess()).toBe('new');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('ends the session when the refresh token is rejected', async () => {
    tokenStorage.set({ access: 'old', refresh: 'r1' });
    mockApi({
      'GET /api/files/1': unauthorized,
      'POST /api/auth/refresh': unauthorized,
    });
    const expired = vi.fn();
    const stopListening = onSessionExpired(expired);

    await expect(apiBlob('/api/files/1')).rejects.toMatchObject({
      status: 401,
    });
    expect(expired).toHaveBeenCalledOnce();
    stopListening();
  });

  it('uses the API detail as the error message', async () => {
    mockApi({
      'GET /api/files/9': {
        status: 404,
        body: { detail: 'Document not found.' },
      },
    });
    await expect(apiBlob('/api/files/9')).rejects.toMatchObject({
      status: 404,
      message: 'Document not found.',
    });
  });
});
