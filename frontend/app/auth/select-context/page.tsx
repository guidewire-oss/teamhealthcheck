'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Loader2 } from 'lucide-react';
import { logout } from '@/lib/auth';
import {
  contextKey,
  describeContext,
  fetchContexts,
  groupContexts,
  routeForLevel,
  selectContext,
  type AuthContext,
} from '@/lib/contexts';

/**
 * Post-sign-in team/role chooser. This is an application step after
 * authentication, not a second login. It is a convenience only: the backend
 * decides the role and re-checks it on every request.
 */
export default function SelectContextPage() {
  const router = useRouter();
  const [contexts, setContexts] = useState<AuthContext[] | null>(null);
  const [selected, setSelected] = useState<string>('');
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
          setSelected(contextKey(list[0]));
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

  const handleContinue = () => {
    const choice = contexts?.find((c) => contextKey(c) === selected);
    if (choice) void open(choice);
  };

  const loading = contexts === null && !error;
  const none = contexts !== null && contexts.length === 0;
  const single = contexts !== null && contexts.length === 1;

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-lg p-8 max-w-md w-full" data-testid="select-context">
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
            <h1 className="text-xl font-semibold text-gray-900 mb-1">Select a team and role</h1>
            <p className="text-sm text-gray-600 mb-6">Choose which dashboard to open.</p>

            {groupContexts(contexts).map((group) => (
              <fieldset key={group.label} className="mb-5">
                <legend className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
                  {group.label}
                </legend>
                <div className="space-y-2">
                  {group.items.map((c) => {
                    const key = contextKey(c);
                    const { title, subtitle } = describeContext(c);
                    return (
                      <label
                        key={key}
                        className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer ${
                          selected === key ? 'border-indigo-500 bg-indigo-50' : 'border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="context"
                          value={key}
                          checked={selected === key}
                          onChange={() => setSelected(key)}
                          className="mt-1"
                        />
                        <span>
                          <span className="block text-sm font-medium text-gray-900">{title}</span>
                          <span className="block text-xs text-gray-500">{subtitle}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}

            <button
              type="submit"
              disabled={!selected || submitting}
              className="w-full bg-indigo-600 text-white py-2.5 rounded-lg font-medium hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting ? 'Opening...' : 'Continue'}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full mt-3 text-sm text-gray-500 hover:text-gray-700"
            >
              Sign out
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
