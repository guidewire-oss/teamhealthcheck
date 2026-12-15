'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Building2, ChevronDown, Loader2, User, Users, type LucideIcon } from 'lucide-react';
import { logout } from '@/lib/auth';
import {
  describeContext,
  fetchContexts,
  findContext,
  roleSections,
  routeForLevel,
  selectContext,
  type AuthContext,
  type ChooserRole,
} from '@/lib/contexts';

const ROLE_ICONS: Record<ChooserRole, LucideIcon> = { org: Building2, lead: Users, member: User };

const podCount = (n: number) => `${n} ${n === 1 ? 'pod' : 'pods'}`;

/**
 * Post-sign-in team/role chooser. This is an application step after
 * authentication, not a second login. It is a convenience only: the backend
 * decides the role and re-checks it on every request.
 */
export default function SelectContextPage() {
  const router = useRouter();
  const [contexts, setContexts] = useState<AuthContext[] | null>(null);
  const [role, setRole] = useState<ChooserRole | ''>('');
  const [podId, setPodId] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const open = useCallback(
    async (context: AuthContext) => {
      setSubmitting(true);
      setError('');
      try {
        const active = await selectContext(context);
        router.replace(routeForLevel(active.levelId));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not open this team.');
        setSubmitting(false);
      }
    },
    [router],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchContexts();
        if (cancelled) return;
        setContexts(list);
        if (list.length === 1) {
          // Nothing to choose: open the only context.
          await open(list[0]);
        } else if (list.length > 1) {
          const first = roleSections(list)[0];
          setRole(first.role);
          setPodId(first.pods.length === 1 ? first.pods[0].id : '');
        }
      } catch {
        if (!cancelled) setError('We could not load your teams. Please try again.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleSignOut = async () => {
    await logout();
    router.replace('/login');
  };

  // Changing role drops the pod: a pod picked under one role is not assumed for another.
  const chooseRole = (next: ChooserRole) => {
    if (next === role) return;
    const pods = roleSections(contexts ?? []).find((s) => s.role === next)?.pods ?? [];
    setRole(next);
    setPodId(pods.length === 1 ? pods[0].id : '');
  };

  // Only a role/pod pair the server listed can be submitted.
  const choice = contexts && role ? findContext(contexts, role, podId) : undefined;

  const handleContinue = () => {
    if (choice) void open(choice);
  };

  const loading = contexts === null && !error;
  const none = contexts !== null && contexts.length === 0;
  const single = contexts !== null && contexts.length === 1;

  return (
    <div className="min-h-screen bg-[#F5F7FB] flex items-center justify-center px-4 py-8">
      <div className="bg-white rounded-xl border border-[#DDE2EA] shadow-sm p-5 sm:p-7 w-full max-w-[28.75rem]" data-testid="select-context">
        {(loading || single) && !error && (
          <div className="text-center">
            <Loader2 className="w-10 h-10 text-indigo-600 animate-spin mx-auto mb-4" />
            <p className="text-gray-600 font-medium">Opening your dashboard...</p>
          </div>
        )}

        {error && (
          <div className="text-center" role="alert">
            <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
            <p className="text-sm text-gray-700 mb-6">{error}</p>
            <div className="flex gap-3">
              <button
                onClick={() => window.location.reload()}
                className="flex-1 bg-indigo-600 text-white py-2.5 rounded-lg font-medium hover:bg-indigo-700"
              >
                Try again
              </button>
              <button
                onClick={handleSignOut}
                className="flex-1 border border-gray-300 text-gray-700 py-2.5 rounded-lg font-medium hover:bg-gray-50"
              >
                Sign out
              </button>
            </div>
          </div>
        )}

        {none && !error && (
          <div className="text-center" data-testid="no-contexts">
            <h1 className="text-lg font-semibold text-gray-900 mb-2">No team access</h1>
            <p className="text-sm text-gray-600 mb-6">
              You are not on any active team yet. Ask your administrator to add you to a team, then sign in again.
            </p>
            <button
              onClick={handleSignOut}
              className="w-full border border-gray-300 text-gray-700 py-2.5 rounded-lg font-medium hover:bg-gray-50"
            >
              Sign out
            </button>
          </div>
        )}

        {contexts !== null && contexts.length > 1 && !error && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleContinue();
            }}
          >
            <div className="mb-5 flex items-center gap-3" data-testid="brand-row">
              <span className="text-base font-bold tracking-wide text-indigo-600">THC</span>
              <span aria-hidden="true" className="h-4 w-px bg-gray-300" />
              <span className="text-sm text-gray-500">Team Health Check</span>
            </div>
            <h1 id="select-context-heading" className="text-2xl leading-8 font-semibold text-gray-900">
              Select your workspace
            </h1>
            <p className="mt-1 mb-5 text-sm text-gray-600">Choose a role and pod to continue.</p>

            <div role="radiogroup" aria-labelledby="select-context-heading" className="space-y-3">
              {roleSections(contexts).map((section) => {
                const active = role === section.role;
                const selectId = `pod-${section.role}`;
                const org = section.role === 'org';
                const Icon = ROLE_ICONS[section.role];
                return (
                  <div
                    key={section.role}
                    className={`rounded-[10px] border p-4 transition-colors ${
                      active ? 'border-indigo-600 bg-[#F5F3FF]' : 'border-[#DDE2EA] bg-white hover:border-gray-300'
                    }`}
                    data-testid={`role-section-${section.role}`}
                  >
                    <label className="flex cursor-pointer items-center gap-3">
                      <input
                        type="radio"
                        name="role"
                        value={section.role}
                        checked={active}
                        onChange={() => chooseRole(section.role)}
                        className="h-4 w-4 shrink-0 accent-indigo-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                      />
                      <span
                        aria-hidden="true"
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                          active ? 'border-indigo-200 bg-white text-indigo-600' : 'border-gray-200 bg-gray-50 text-gray-400'
                        }`}
                      >
                        <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-base font-semibold leading-6 text-gray-900">{section.label}</span>
                        {org && (
                          <span className="block text-xs text-gray-500">
                            {describeContext(contexts.find((c) => c.type === 'org')!).subtitle}
                          </span>
                        )}
                      </span>
                      {!org && (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                            active ? 'bg-indigo-100 text-indigo-700' : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {podCount(section.pods.length)}
                        </span>
                      )}
                    </label>
                    {!org && (
                      <div className="mt-3 pl-[3.25rem]">
                        <label htmlFor={selectId} className="mb-2 block text-[0.8125rem] font-medium text-gray-700">
                          {section.label} pod
                        </label>
                        <div className="relative">
                          <select
                            id={selectId}
                            name={selectId}
                            value={active ? podId : ''}
                            disabled={!active || submitting}
                            onChange={(e) => setPodId(e.target.value)}
                            title={active ? section.pods.find((p) => p.id === podId)?.name : undefined}
                            className="block h-[42px] w-full min-w-0 appearance-none truncate rounded-lg border border-[#DDE2EA] bg-white pl-3 pr-9 text-sm text-gray-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500"
                          >
                            <option value="">Select a pod</option>
                            {section.pods.map((pod) => (
                              <option key={pod.id} value={pod.id}>
                                {pod.name}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            aria-hidden="true"
                            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="submit"
              disabled={!choice || submitting}
              className="mt-5 h-11 w-full rounded-lg bg-indigo-600 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Opening...' : 'Continue'}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="mx-auto mt-2 block h-10 rounded-lg px-4 text-sm text-gray-600 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
            >
              Sign out
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
