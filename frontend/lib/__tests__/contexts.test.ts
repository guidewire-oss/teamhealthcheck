import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/api/client', () => ({ API_BASE_URL: '' }));

const authenticatedFetch = vi.fn();
const setAuthData = vi.fn();
vi.mock('@/lib/auth', () => ({ authenticatedFetch: (...a: unknown[]) => authenticatedFetch(...a), setAuthData: (...a: unknown[]) => setAuthData(...a) }));

const clearTeamCache = vi.fn();
vi.mock('@/lib/api/teams', () => ({ clearTeamCache: () => clearTeamCache() }));

const broadcastContext = vi.fn();
vi.mock('@/lib/context-sync', () => ({ broadcastContext: (m: unknown) => broadcastContext(m) }));

import {
  contextKey,
  describeContext,
  fetchContexts,
  groupContexts,
  routeForLevel,
  selectContext,
  type AuthContext,
} from '../contexts';

const podA: AuthContext = { type: 'team', teamId: 'a', teamName: 'Pod A', role: 'lead', levelId: 'level-4' };
const podB: AuthContext = { type: 'team', teamId: 'b', teamName: 'Pod B', role: 'member', levelId: 'level-5' };
const org: AuthContext = { type: 'org', role: 'org', levelId: 'level-3' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('routeForLevel', () => {
  it.each([
    ['level-admin', '/admin'],
    ['level-1', '/manager'],
    ['level-3', '/manager'],
    ['level-4', '/dashboard'],
    ['level-5', '/home'],
    ['unknown', '/home'],
  ])('%s -> %s', (level, route) => {
    expect(routeForLevel(level)).toBe(route);
  });
});

describe('describeContext', () => {
  it('labels the reported example: Pod A as Team Lead, Pod B as User', () => {
    expect(describeContext(podA).title).toBe('Pod A — Team Lead dashboard');
    expect(describeContext(podB).title).toBe('Pod B — User dashboard');
  });

  it('labels an organization context by its level', () => {
    expect(describeContext(org).title).toBe('Organization — Manager dashboard');
  });
});

describe('groupContexts', () => {
  it('orders organization, then leads, then users, and omits empty groups', () => {
    const groups = groupContexts([podB, podA, org]);
    expect(groups.map((g) => g.label)).toEqual(['Organization', 'Team Lead', 'User']);
    expect(groupContexts([podB]).map((g) => g.label)).toEqual(['User']);
  });

  it("keeps a manager's organization context with their lead and user pods, dropping none", () => {
    // A manager (level-3) who also leads Pod A and is a developer in Pod B and Pod C.
    const podC: AuthContext = { type: 'team', teamId: 'c', teamName: 'Pod C', role: 'member', levelId: 'level-5' };
    const input = [podB, podC, podA, org];
    const groups = groupContexts(input);

    expect(groups).toEqual([
      { label: 'Organization', items: [org] },
      { label: 'Team Lead', items: [podA] },
      { label: 'User', items: [podB, podC] },
    ]);
    expect(groups.flatMap((g) => g.items)).toHaveLength(input.length);
  });
});

describe('contextKey', () => {
  it('distinguishes teams and the organization', () => {
    expect(new Set([contextKey(podA), contextKey(podB), contextKey(org)]).size).toBe(3);
  });
});

describe('fetchContexts', () => {
  it('returns the server list', async () => {
    authenticatedFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ contexts: [podA, podB] }) });
    await expect(fetchContexts()).resolves.toEqual([podA, podB]);
  });

  it('throws on a failed request so callers fail closed', async () => {
    authenticatedFetch.mockResolvedValue({ ok: false, status: 500 });
    await expect(fetchContexts()).rejects.toThrow();
  });
});

describe('selectContext', () => {
  it('sends only the type and team, never a role', async () => {
    authenticatedFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ context: podB, accessToken: 't', refreshToken: 'r', expiresIn: 1, user: {} }) });
    await selectContext(podB);
    const body = JSON.parse(authenticatedFetch.mock.calls[0][1].body);
    expect(body).toEqual({ type: 'team', teamId: 'b' });
  });

  it('sends only the type for the organization context', async () => {
    authenticatedFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ context: org, accessToken: 't', refreshToken: 'r', expiresIn: 1, user: {} }) });
    await expect(selectContext(org)).resolves.toEqual(org);
    const [url, init] = authenticatedFetch.mock.calls[0];
    expect(url).toBe('/api/v1/auth/context');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ type: 'org' });
  });

  it('stores the new session, clears team caches and tells other tabs', async () => {
    authenticatedFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ context: podA, accessToken: 't', refreshToken: 'r', expiresIn: 1, user: {} }) });
    await expect(selectContext(podA)).resolves.toEqual(podA);
    expect(setAuthData).toHaveBeenCalledTimes(1);
    expect(setAuthData).toHaveBeenCalledWith({ context: podA, accessToken: 't', refreshToken: 'r', expiresIn: 1, user: {} });
    expect(clearTeamCache).toHaveBeenCalledTimes(1);
    expect(broadcastContext).toHaveBeenCalledWith({ kind: 'switched', levelId: 'level-4', teamId: 'a' });
  });

  it('keeps the existing session when the server refuses', async () => {
    authenticatedFetch.mockResolvedValue({ ok: false, status: 403 });
    await expect(selectContext(podA)).rejects.toThrow(/access/i);
    expect(setAuthData).not.toHaveBeenCalled();
    expect(clearTeamCache).not.toHaveBeenCalled();
  });
});
