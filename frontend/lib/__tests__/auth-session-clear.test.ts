import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/api/client', () => ({ API_BASE_URL: '' }));

const broadcastContext = vi.fn();
vi.mock('@/lib/context-sync', () => ({ broadcastContext: (m: unknown) => broadcastContext(m) }));

import { clearAuthData, logout, refreshAccessToken } from '../auth';

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  localStorage.setItem('accessToken', 'a');
  localStorage.setItem('refreshToken', 'r');
});
afterEach(() => vi.unstubAllGlobals());

describe('ending the shared session tells other tabs', () => {
  it('clearAuthData removes the tokens and broadcasts a logout', () => {
    clearAuthData();
    expect(localStorage.getItem('accessToken')).toBeNull();
    expect(localStorage.getItem('refreshToken')).toBeNull();
    expect(broadcastContext).toHaveBeenCalledTimes(1);
    expect(broadcastContext).toHaveBeenCalledWith({ kind: 'logout' });
  });

  it('a refresh the server refuses clears the session and broadcasts', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401 });
    await expect(refreshAccessToken()).resolves.toBeNull();
    expect(localStorage.getItem('refreshToken')).toBeNull();
    expect(broadcastContext).toHaveBeenCalledTimes(1);
    expect(broadcastContext).toHaveBeenCalledWith({ kind: 'logout' });
  });

  it('a refresh refused as forbidden also clears and broadcasts', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403 });
    await expect(refreshAccessToken()).resolves.toBeNull();
    expect(localStorage.getItem('refreshToken')).toBeNull();
    expect(broadcastContext).toHaveBeenCalledWith({ kind: 'logout' });
  });

  it.each([400, 429, 500, 502, 503])('a %i from refresh keeps the session and broadcasts nothing', async (status) => {
    fetchMock.mockResolvedValue({ ok: false, status });
    await expect(refreshAccessToken()).resolves.toBeNull();
    expect(localStorage.getItem('accessToken')).toBe('a');
    expect(localStorage.getItem('refreshToken')).toBe('r');
    expect(broadcastContext).not.toHaveBeenCalled();
  });

  it('a refresh that fails on the network keeps the session and broadcasts nothing', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(refreshAccessToken()).resolves.toBeNull();
    expect(localStorage.getItem('refreshToken')).toBe('r');
    expect(broadcastContext).not.toHaveBeenCalled();
  });

  it('a successful refresh keeps the session and broadcasts nothing', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ accessToken: 'new' }) });
    await expect(refreshAccessToken()).resolves.toBe('new');
    expect(localStorage.getItem('accessToken')).toBe('new');
    expect(broadcastContext).not.toHaveBeenCalled();
  });

  it('logout broadcasts exactly once, even when the logout request fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    await logout();
    expect(localStorage.getItem('accessToken')).toBeNull();
    expect(broadcastContext).toHaveBeenCalledTimes(1);
  });
});
