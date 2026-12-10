import { CheckCircle } from 'lucide-react';
import { formatPeriodLabel } from '@/lib/assessment-period';

export interface CompletedPod {
  teamId: string;
  teamName: string;
  hasScore: boolean;
}

export interface CompletedPodGroup {
  period: string;
  pods: CompletedPod[];
}

export default function CompletedPodsPanel({ groups }: { groups: CompletedPodGroup[] }) {
  return (
    <aside data-testid="completed-pods-panel" className="flex min-w-0 flex-col rounded-xl border border-indigo-100 bg-white p-5">
      <div className="mb-4">
        <h4 className="text-lg font-semibold text-gray-900">Completed pods</h4>
        <p className="mt-1 text-sm text-gray-500">Post-workshop submissions by assessment period</p>
      </div>
      {groups.length === 0 ? (
        <p data-testid="completed-pods-empty" className="py-8 text-center text-sm text-gray-500">
          No completed post-workshop surveys for this period
        </p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Completed post-workshop pods"
          data-testid="completed-pods-scroll"
          className="max-h-80 overflow-y-auto overscroll-contain pr-3 [scrollbar-gutter:stable] [scrollbar-width:thin] [scrollbar-color:#94a3b8_#e2e8f0] xl:max-h-[28rem] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-track]:bg-slate-200 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-400"
        >
          {groups.map((group) => (
            <section
              key={group.period}
              data-testid={`completed-pod-group-${group.period}`}
              className="border-t border-gray-200 py-5 first:border-t-0 first:pt-0"
            >
              <h5 className="mb-3 text-sm font-semibold text-gray-900">
                {formatPeriodLabel(group.period)}{' '}
                <span className="font-medium text-gray-500">({group.pods.length} {group.pods.length === 1 ? 'pod' : 'pods'})</span>
              </h5>
              <div className="flex flex-wrap gap-2">
                {group.pods.map((pod) => (
                  <span
                    key={pod.teamId}
                    data-testid={`completed-pod-${group.period}-${pod.teamId}`}
                    className="inline-flex max-w-full items-center gap-1.5 break-words rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700"
                  >
                    <CheckCircle className="h-3.5 w-3.5 flex-shrink-0 text-indigo-400" aria-hidden="true" />
                    <span className="min-w-0 whitespace-normal">{pod.teamName}</span>
                  </span>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </aside>
  );
}
