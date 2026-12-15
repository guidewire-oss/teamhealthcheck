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
  findContext,
  roleSections,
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

describe('roleSections', () => {
  const pod = (id: string, role: 'lead' | 'member', name = `Pod ${id}`): AuthContext => ({
    type: 'team', teamId: id, teamName: name, role, levelId: role === 'lead' ? 'level-4' : 'level-5',
  });

  it('orders organization, Team Lead, User and omits empty roles', () => {
    expect(roleSections([podB, podA, org]).map((s) => s.label)).toEqual(['Organization', 'Team Lead', 'User']);
    expect(roleSections([podB]).map((s) => s.role)).toEqual(['member']);
  });

  it('keeps 2 lead pods and 5 member pods in their own role lists', () => {
    const leads = [pod('l1', 'lead'), pod('l2', 'lead')];
    const members = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => pod(id, 'member'));
    const sections = roleSections([...members, ...leads]);
    expect(sections.find((s) => s.role === 'lead')!.pods.map((p) => p.id)).toEqual(['l1', 'l2']);
    expect(sections.find((s) => s.role === 'member')!.pods.map((p) => p.id)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
  });

  it('does not copy a pod into a role the server did not grant', () => {
    const sections = roleSections([pod('x', 'lead')]);
    expect(sections.map((s) => s.role)).toEqual(['lead']);
  });

  it('lists a pod under both roles only when the server returns both', () => {
    const sections = roleSections([pod('x', 'lead'), pod('x', 'member')]);
    expect(sections.map((s) => s.pods.map((p) => p.id))).toEqual([['x'], ['x']]);
  });

  it('removes duplicate pod IDs and sorts by readable name', () => {
    const sections = roleSections([pod('2', 'member', 'Zeta'), pod('1', 'member', 'Alpha'), pod('2', 'member', 'Zeta')]);
    expect(sections[0].pods).toEqual([{ id: '1', name: 'Alpha' }, { id: '2', name: 'Zeta' }]);
  });

  it('gives the organization role no pod list', () => {
    expect(roleSections([org])[0].pods).toEqual([]);
  });
});

describe('findContext', () => {
  it('returns only a role and pod pair that was listed', () => {
    expect(findContext([podA, podB], 'lead', 'a')).toBe(podA);
    expect(findContext([podA, podB], 'member', 'a')).toBeUndefined();
    expect(findContext([podA, podB], 'lead', '')).toBeUndefined();
    expect(findContext([podA, org], 'org', '')).toBe(org);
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
    expect(body).toEqual({ type: 'team', teamId: 'b', role: 'member' });
  });

  it('sends only the type for the organization context', async () => {
    authenticatedFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ context: org, accessToken: 't', refreshToken: 'r', expiresIn: 1, user: {} }) });
    await expect(selectContext(org)).resolves.toEqual(org);
    const [url, init] = authenticatedFetch.mock.calls[0];
    expect(url).toBe('/api/v1/auth/context');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ type: 'org', role: 'org' });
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
