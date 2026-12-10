import { formatPeriodLabel } from '@/lib/assessment-period';
import { ALL_PERIODS, SurveyKind } from '@/lib/dashboard/team-lead-metrics';

interface DashboardControlRowProps {
  /** Sit in an existing header row instead of adding a separate block. */
  embedded?: boolean;
  /** Place the survey toggle on the left and the period selector on the right. */
  spread?: boolean;
  showScoreBands: boolean;
  showSurveyType: boolean;
  surveyType: SurveyKind;
  onSurveyTypeChange: (surveyType: SurveyKind) => void;
  periodMode: 'hidden' | 'single' | 'with-all';
  period: string;
  onPeriodChange: (period: string) => void;
  periodOptions: string[];
  periodLabels: Record<string, string>;
}

export default function DashboardControlRow({
  embedded = false,
  spread = false,
  showScoreBands,
  showSurveyType,
  surveyType,
  onSurveyTypeChange,
  periodMode,
  period,
  onPeriodChange,
  periodOptions,
  periodLabels,
}: DashboardControlRowProps) {
  const surveyToggle = showSurveyType ? (
    <div
      data-testid="survey-type-toggle"
      role="group"
      aria-label="Survey type"
      className="flex items-center gap-1 rounded-lg bg-gray-100 p-1"
    >
      <button
        type="button"
        data-testid="survey-type-individual"
        aria-pressed={surveyType === 'individual'}
        onClick={() => onSurveyTypeChange('individual')}
        className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
          surveyType === 'individual' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'
        }`}
      >
        Individual
      </button>
      <button
        type="button"
        data-testid="survey-type-post-workshop"
        aria-pressed={surveyType === 'post_workshop'}
        onClick={() => onSurveyTypeChange('post_workshop')}
        className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
          surveyType === 'post_workshop' ? 'bg-white text-indigo-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'
        }`}
      >
        Post-workshop
      </button>
    </div>
  ) : null;

  const periodSelector = periodMode !== 'hidden' ? (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <label htmlFor="period-filter" className="text-sm text-gray-600">
        Assessment period
      </label>
      <select
        id="period-filter"
        data-testid="period-filter"
        value={period}
        onChange={(event) => onPeriodChange(event.target.value)}
        className="max-w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-transparent focus:ring-2 focus:ring-indigo-500"
      >
        {periodMode === 'with-all' && <option value={ALL_PERIODS}>All periods</option>}
        {periodOptions.map((option) => (
          <option key={option} value={option}>
            {periodLabels[option] ?? formatPeriodLabel(option)}
          </option>
        ))}
      </select>
    </div>
  ) : null;

  if (!showScoreBands && !surveyToggle && !periodSelector) return null;

  if (showScoreBands) {
    return (
      <div
        data-testid="score-band-legend"
        className="mb-6 flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs font-medium"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-semibold text-gray-500">Score bands:</span>
          <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-emerald-800">2.7 – 3.0 Excellent</span>
          <span className="rounded-full bg-green-100 px-2.5 py-1 text-green-800">2.3 – 2.6 Good</span>
          <span className="rounded-full bg-yellow-100 px-2.5 py-1 text-yellow-800">1.7 – 2.2 Fair</span>
          <span className="rounded-full bg-red-100 px-2.5 py-1 text-red-800">1.0 – 1.6 Poor</span>
        </div>
        {surveyToggle}
      </div>
    );
  }

  if (spread) {
    return (
      <div className="mb-6 flex w-full flex-wrap items-center gap-3">
        {surveyToggle}
        {periodSelector && <div className="ml-auto max-w-full">{periodSelector}</div>}
      </div>
    );
  }

  return (
    <div className={embedded ? 'flex flex-wrap items-center justify-end gap-3' : 'mb-6 flex flex-wrap items-center justify-end gap-3'}>
      {surveyToggle}
      {periodSelector}
    </div>
  );
}
