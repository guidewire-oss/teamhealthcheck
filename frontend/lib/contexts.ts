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

export type ChooserRole = AuthContext['role'];

export interface RoleSection {
  role: ChooserRole;
  label: string;
  /** Pods the server lists for this role only; empty for the organization role. */
  pods: { id: string; name: string }[];
}

const ROLE_LABELS: Record<ChooserRole, string> = { org: 'Organization', lead: 'Team Lead', member: 'User' };

/**
 * Role sections for the chooser: organization, Team Lead, then User. Each pod
 * list holds only the pods the server granted under that role, de-duplicated
 * by pod ID and sorted by name. A pod is never copied between roles.
 */
export function roleSections(contexts: AuthContext[]): RoleSection[] {
  const sections: RoleSection[] = [];
  for (const role of ['org', 'lead', 'member'] as const) {
    const items = contexts.filter((c) => c.role === role && (role === 'org' ? c.type === 'org' : c.type === 'team' && !!c.teamId));
    if (items.length === 0) continue;
    const pods = new Map<string, string>();
    if (role !== 'org') {
      for (const c of items) if (!pods.has(c.teamId!)) pods.set(c.teamId!, c.teamName || c.teamId!);
    }
    sections.push({
      role,
      label: ROLE_LABELS[role],
      pods: [...pods].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    });
  }
  return sections;
}

/** The server-listed context for a role and pod, or undefined when the pair is not offered. */
export function findContext(contexts: AuthContext[], role: ChooserRole, podId: string): AuthContext | undefined {
  if (role === 'org') return contexts.find((c) => c.type === 'org');
  return contexts.find((c) => c.type === 'team' && c.role === role && c.teamId === podId);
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
    // The role is an assertion the server checks against its own records.
    body: JSON.stringify({ type: c.type, teamId: c.teamId, role: c.role }),
  });
  if (!res.ok) throw new Error(res.status === 403 ? 'You do not have access to this team.' : 'Could not open this team. Please try again.');

  const data = (await res.json()) as SelectContextResponse;
  clearTeamCache();
  setAuthData(data);
  broadcastContext({ kind: 'switched', levelId: data.context.levelId, teamId: data.context.teamId });
  return data.context;
}
