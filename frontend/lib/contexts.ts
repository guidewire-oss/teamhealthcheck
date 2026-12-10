import { API_BASE_URL } from '@/lib/api/client';
import { authenticatedFetch, setAuthData, type LoginResponse } from '@/lib/auth';
import { clearTeamCache } from '@/lib/api/teams';
import { broadcastContext } from '@/lib/context-sync';

/** One team/role choice the server says this user may open. */
export interface AuthContext {
  type: 'team' | 'org';
  teamId?: string;
  teamName?: string;
  role: 'lead' | 'member' | 'org';
  /** Effective hierarchy level the session runs as in this context. */
  levelId: string;
}

interface SelectContextResponse extends LoginResponse {
  context: AuthContext;
}

/** Where a session with this effective level lands. */
export function routeForLevel(levelId: string): string {
  if (levelId === 'admin' || levelId === 'level-admin') return '/admin';
  if (['level-1', 'level-2', 'level-3'].includes(levelId)) return '/manager';
  if (levelId === 'level-4') return '/dashboard';
  return '/home';
}

export function contextKey(c: AuthContext): string {
  return c.type === 'org' ? 'org' : `team:${c.teamId}`;
}

const ORG_LABELS: Record<string, string> = {
  'level-admin': 'Administrator',
  'level-1': 'VP',
  'level-2': 'Director',
  'level-3': 'Manager',
};

/** Human-readable label, e.g. "Pod A — Team Lead dashboard". */
export function describeContext(c: AuthContext): { title: string; subtitle: string } {
  if (c.type === 'org') {
    const label = ORG_LABELS[c.levelId] ?? 'Organization';
    return { title: `Organization — ${label} dashboard`, subtitle: 'All teams in your organization' };
  }
  const name = c.teamName || c.teamId || 'Team';
  return c.role === 'lead'
    ? { title: `${name} — Team Lead dashboard`, subtitle: 'Lead access for this team only' }
    : { title: `${name} — User dashboard`, subtitle: 'Regular team member access' };
}

/** Groups contexts for display: organization first, then leads, then members. */
export function groupContexts(contexts: AuthContext[]): { label: string; items: AuthContext[] }[] {
  const groups = [
    { label: 'Organization', items: contexts.filter((c) => c.type === 'org') },
    { label: 'Team Lead', items: contexts.filter((c) => c.type === 'team' && c.role === 'lead') },
    { label: 'User', items: contexts.filter((c) => c.type === 'team' && c.role === 'member') },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** Loads the contexts the server allows. Throws on any failure: callers fail closed. */
export async function fetchContexts(): Promise<AuthContext[]> {
  const res = await authenticatedFetch(`${API_BASE_URL}/api/v1/auth/contexts`);
  if (!res.ok) throw new Error(`contexts request failed (${res.status})`);
  const body = (await res.json()) as { contexts?: AuthContext[] };
  return body.contexts ?? [];
}

/**
 * Opens one context. The server validates it and returns tokens scoped to it;
 * only then do we replace the stored session. Team-specific caches are cleared
 * and other tabs are told to follow.
 */
export async function selectContext(c: AuthContext): Promise<AuthContext> {
  const res = await authenticatedFetch(`${API_BASE_URL}/api/v1/auth/context`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: c.type, teamId: c.teamId }),
  });
  if (!res.ok) throw new Error(res.status === 403 ? 'You do not have access to this team.' : 'Could not open this team. Please try again.');

  const data = (await res.json()) as SelectContextResponse;
  clearTeamCache();
  setAuthData(data);
  broadcastContext({ kind: 'switched', levelId: data.context.levelId, teamId: data.context.teamId });
  return data.context;
}
