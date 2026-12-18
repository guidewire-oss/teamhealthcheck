import { ReactNode, useState } from 'react';
import { ChevronDown, Info, LayoutGrid, List, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { formatMonthYear } from '@/lib/assessment-period';
import { HEALTH_DIMENSIONS } from '@/lib/data';
import {
  averageScores,
  DashboardSubmission,
  periodHeading,
  PeriodGroup,
} from '@/lib/dashboard/team-lead-metrics';

interface IndividualResponsesPanelProps {
  groups: PeriodGroup[];
  periodControl: ReactNode;
  responseView: 'matrix' | 'cards';
  onResponseViewChange: (view: 'matrix' | 'cards') => void;
  collapsedCards: Set<string>;
  onToggleCard: (sessionId: string) => void;
  onToggleAll: () => void;
}

const shortDimensionNames: Record<string, string> = {
  'Delivering Value': 'D.Value',
  'Health of Codebase': 'Codebase',
  'Pawns or Players': 'Autonomy',
  'Easy to Release': 'Release',
  'Suitable Process': 'Process',
};

function shortDimensionName(name: string): string {
  return shortDimensionNames[name] || name;
}

function scoreDotColor(score: number): string {
  if (score === 3) return '#10B981';
  if (score === 2) return '#F59E0B';
  return '#EF4444';
}

function scoreTextClass(score: number): string {
  if (score === 3) return 'text-green-600';
  if (score === 2) return 'text-yellow-600';
  return 'text-red-600';
}

function scoreLabel(score: number): string {
  if (score === 3) return 'Green';
  if (score === 2) return 'Yellow';
  return 'Red';
}

function averageBadgeStyle(avg: number): { backgroundColor: string; color: string } {
  if (avg >= 2.5) return { backgroundColor: '#D1FAE5', color: '#065F46' };
  if (avg >= 1.5) return { backgroundColor: '#FEF3C7', color: '#92400E' };
  return { backgroundColor: '#FEE2E2', color: '#991B1B' };
}

export default function IndividualResponsesPanel({
  groups,
  periodControl,
  responseView,
  onResponseViewChange,
  collapsedCards,
  onToggleCard,
  onToggleAll,
}: IndividualResponsesPanelProps) {
  const [tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    dimensionName: string;
    score: number;
    trend: string;
    comment: string;
  } | null>(null);
  const siblingPeriods = groups.map((group) => group.period);
  const sessionIds = groups.flatMap((group) => group.submissions.map((submission) => submission.sessionId));
  const allCollapsed = sessionIds.length > 0 && sessionIds.every((id) => collapsedCards.has(id));

  const firstHeading = groups.length > 0 ? periodHeading(groups[0].period, siblingPeriods) : '';

  return (
    <div data-testid="responses-section">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-gray-900">Individual Team Responses</h2>
        {periodControl}
      </div>

      {groups.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h3 data-testid="period-heading" className="text-sm font-semibold text-gray-800">{firstHeading}</h3>
          <div className="flex items-center gap-1 rounded-lg bg-gray-100 p-1">
            <button
              type="button"
              data-testid="matrix-view-btn"
              onClick={() => onResponseViewChange('matrix')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                responseView === 'matrix' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
              Matrix
            </button>
            <button
              type="button"
              data-testid="cards-view-btn"
              onClick={() => onResponseViewChange('cards')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                responseView === 'cards' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <List className="h-4 w-4" />
              Cards
            </button>
          </div>
        </div>
      )}

      {groups.length === 0 ? (
        <p className="py-12 text-center text-gray-500">No individual responses available</p>
      ) : responseView === 'matrix' ? (
        <div className="space-y-8">
          {groups.map((group, index) => (
            <PeriodMatrix
              key={group.period || 'unspecified'}
              group={group}
              heading={periodHeading(group.period, siblingPeriods)}
              showHeading={index > 0}
              onTooltip={setTooltip}
            />
          ))}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-1 text-xs text-gray-500">
            <span className="font-medium text-gray-600">Score:</span>
            <div className="flex items-center gap-1.5"><span className="inline-block h-4 w-4 rounded-full bg-green-500" /> Green (Good)</div>
            <div className="flex items-center gap-1.5"><span className="inline-block h-4 w-4 rounded-full" style={{ backgroundColor: '#F59E0B' }} /> Yellow (Medium)</div>
            <div className="flex items-center gap-1.5"><span className="inline-block h-4 w-4 rounded-full bg-red-500" /> Red (Poor)</div>
            <span className="ml-2 font-medium text-gray-600">Trend:</span>
            <div className="flex items-center gap-1"><TrendingUp className="h-3.5 w-3.5 text-green-500" /> Improving</div>
            <div className="flex items-center gap-1"><Minus className="h-3.5 w-3.5 text-gray-400" /> Stable</div>
            <div className="flex items-center gap-1"><TrendingDown className="h-3.5 w-3.5 text-red-500" /> Declining</div>
            <div className="ml-auto flex items-center gap-1.5 rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-1 text-indigo-600">
              <Info className="h-3.5 w-3.5 flex-shrink-0" />
              <span className="font-medium">Hover a cell for details</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onToggleAll}
              className="flex items-center gap-1.5 text-xs font-medium text-indigo-600 transition-colors hover:text-indigo-800"
            >
              <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${allCollapsed ? '' : 'rotate-180'}`} />
              {allCollapsed ? 'Expand all' : 'Collapse all'}
            </button>
          </div>
          {groups.map((group, index) => (
            <section key={group.period || 'unspecified'} className="space-y-3">
              {index > 0 && (
                <h3 data-testid="period-heading" className="text-sm font-semibold text-gray-800">
                  {periodHeading(group.period, siblingPeriods)}
                </h3>
              )}
              {group.submissions.map((response) => (
                <ResponseCard
                  key={response.sessionId}
                  response={response}
                  collapsed={collapsedCards.has(response.sessionId)}
                  onToggle={() => onToggleCard(response.sessionId)}
                />
              ))}
            </section>
          ))}
        </div>
      )}

      {tooltip && (
        <div className="pointer-events-none fixed z-50" style={{ left: tooltip.x + 14, top: tooltip.y - 8 }}>
          <div className="max-w-[220px] rounded-lg bg-gray-900 px-3 py-2 text-xs text-white shadow-xl">
            <p className="mb-1 font-semibold">{tooltip.dimensionName}</p>
            <p>Score: <span className="font-medium">{scoreLabel(tooltip.score)}</span></p>
            {tooltip.trend && <p>Trend: <span className="capitalize">{tooltip.trend}</span></p>}
            {tooltip.comment && (
              <p className="mt-1 whitespace-normal text-gray-300" data-testid="comment">{tooltip.comment}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PeriodMatrix({
  group,
  heading,
  showHeading,
  onTooltip,
}: {
  group: PeriodGroup;
  heading: string;
  showHeading: boolean;
  onTooltip: (tooltip: {
    x: number;
    y: number;
    dimensionName: string;
    score: number;
    trend: string;
    comment: string;
  } | null) => void;
}) {
  return (
    <div>
      {showHeading && (
        <h3 data-testid="period-heading" className="mb-2 text-sm font-semibold text-gray-800">{heading}</h3>
      )}
      <div className="overflow-x-auto rounded-lg border border-gray-200">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50">
              <th className="sticky left-0 z-10 min-w-[148px] border-r border-gray-200 bg-gray-50 px-4 py-3 text-left font-semibold text-gray-700">
                Member
              </th>
              {HEALTH_DIMENSIONS.map((dimension) => (
                <th key={dimension.id} className="min-w-[80px] px-3 py-3 text-center font-medium text-gray-600">
                  <span className="mx-auto block max-w-[72px] truncate">{shortDimensionName(dimension.name)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {group.submissions.map((response) => (
              <tr key={response.sessionId} className="group/row border-b border-gray-100 transition-colors hover:bg-indigo-50/30" data-testid="response-card">
                <td className="sticky left-0 z-10 border-r border-gray-200 bg-white px-4 py-3 transition-colors group-hover/row:bg-indigo-50/30">
                  <div className="max-w-[128px] truncate font-medium text-gray-900" title={response.userName}>{response.userName}</div>
                  <div className="text-xs text-gray-400">{response.date ? formatMonthYear(response.date) : ''}</div>
                </td>
                {HEALTH_DIMENSIONS.map((dimension) => {
                  const resp = response.responses.find((item) => item.dimensionId === dimension.id);
                  const TrendIcon = resp?.trend === 'improving' ? TrendingUp : resp?.trend === 'declining' ? TrendingDown : Minus;
                  const trendColor = resp?.trend === 'improving' ? 'text-green-500' : resp?.trend === 'declining' ? 'text-red-500' : 'text-gray-400';
                  return (
                    <td
                      key={dimension.id}
                      className="cursor-default px-3 py-3 text-center"
                      onMouseEnter={(event) => resp && onTooltip({
                        x: event.clientX,
                        y: event.clientY,
                        dimensionName: dimension.name,
                        score: resp.score,
                        trend: resp.trend,
                        comment: resp.comment,
                      })}
                      onMouseMove={(event) => resp && onTooltip({
                        x: event.clientX,
                        y: event.clientY,
                        dimensionName: dimension.name,
                        score: resp.score,
                        trend: resp.trend,
                        comment: resp.comment,
                      })}
                      onMouseLeave={() => onTooltip(null)}
                    >
                      {resp ? (
                        <div className="relative flex flex-col items-center gap-0.5">
                          <span
                            className="inline-block h-5 w-5 rounded-full"
                            style={{ backgroundColor: scoreDotColor(resp.score) }}
                            aria-label={scoreLabel(resp.score)}
                            data-testid={`matrix-score-${response.sessionId}-${dimension.id}`}
                          />
                          <TrendIcon className={`h-3 w-3 ${trendColor}`} data-testid={`matrix-trend-${response.sessionId}-${dimension.id}`} />
                          {resp.comment && (
                            <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-indigo-400" data-testid={`matrix-comment-${response.sessionId}-${dimension.id}`} />
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-gray-300">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="border-t-2 border-gray-300 bg-gray-50">
              <td className="sticky left-0 z-10 border-r border-gray-200 bg-gray-50 px-4 py-3 text-sm font-semibold text-gray-700">Team Average</td>
              {HEALTH_DIMENSIONS.map((dimension) => {
                const average = averageScores(group.submissions, dimension.id);
                return (
                  <td key={dimension.id} className="px-3 py-3 text-center">
                    <span
                      className="inline-block rounded-full px-2 py-0.5 text-xs font-semibold"
                      style={average == null ? undefined : averageBadgeStyle(average)}
                    >
                      {average == null ? '—' : average.toFixed(1)}
                    </span>
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ResponseCard({
  response,
  collapsed,
  onToggle,
}: {
  response: DashboardSubmission;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const greenCount = response.responses.filter((item) => item.score === 3).length;
  const yellowCount = response.responses.filter((item) => item.score === 2).length;
  const redCount = response.responses.filter((item) => item.score === 1).length;

  return (
    <div className="overflow-hidden rounded-lg border" data-testid="response-card">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        data-testid={`response-card-toggle-${response.sessionId}`}
        className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-gray-50"
      >
        <div className="flex items-center gap-3">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">{response.userName}</h3>
            <p className="text-xs text-gray-400">{response.date ? formatMonthYear(response.date) : ''}</p>
          </div>
          {collapsed && (
            <div className="ml-2 flex items-center gap-1.5">
              {greenCount > 0 && <span className="flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700"><span className="inline-block h-2 w-2 rounded-full bg-green-500" />{greenCount}</span>}
              {yellowCount > 0 && <span className="flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700"><span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: '#F59E0B' }} />{yellowCount}</span>}
              {redCount > 0 && <span className="flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700"><span className="inline-block h-2 w-2 rounded-full bg-red-500" />{redCount}</span>}
            </div>
          )}
        </div>
        <ChevronDown className={`h-4 w-4 flex-shrink-0 text-gray-400 transition-transform duration-200 ${collapsed ? '' : 'rotate-180'}`} />
      </button>
      {!collapsed && (
        <div className="border-t border-gray-100 px-4 pb-4">
          <div className="grid grid-cols-1 gap-3 pt-3 md:grid-cols-2 lg:grid-cols-3">
            {response.responses.map((resp) => {
              const dimension = HEALTH_DIMENSIONS.find((item) => item.id === resp.dimensionId);
              return (
                <div key={resp.dimensionId} className="rounded bg-gray-50 p-3">
                  <div className="mb-2 flex items-start justify-between">
                    <span className="text-sm font-medium text-gray-700">{dimension?.name || resp.dimensionId}</span>
                    <span className={`rounded px-2 py-1 text-xs font-semibold ${scoreTextClass(resp.score)}`} data-testid="score-indicator">
                      {scoreLabel(resp.score)}
                    </span>
                  </div>
                  {resp.comment && <p className="mt-2 text-xs text-gray-600" data-testid="comment">{resp.comment}</p>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
