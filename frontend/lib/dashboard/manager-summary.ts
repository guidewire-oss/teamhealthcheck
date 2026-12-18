import { compareAssessmentPeriods, describePeriodOptions, formatPeriodLabel, parseAssessmentPeriod } from '@/lib/assessment-period';
import { HEALTH_DIMENSIONS } from '@/lib/data';

export interface ManagerSummaryDimension {
  dimensionId: string;
  avgScore: number;
  responseCount: number;
}

/** One authorized team as returned for the post-workshop Summary query. */
export interface ManagerSummaryTeam {
  teamId: string;
  teamName: string;
  submissionCount: number;
  overallHealth: number | null;
  hasScore: boolean;
  submittedAt?: string | null;
  dimensions: ManagerSummaryDimension[];
  /** Current health-check opt-in. Null or omitted means the payload did not say. */
  healthCheckEnabled?: boolean | null;
}

/** Overview bar colours by displayed position: oldest first, then the next three. */
export const TREND_POSITION_COLORS = ['#DC2626', '#2563EB', '#16A34A', '#f97316'] as const;

export interface TrendPeriodScores {
  period: string;
  scores: Record<string, number | null>;
}

export interface TrendBar {
  dimensionId: string;
  dimension: string;
  periods: { period: string; label: string; score: number | null; color: string }[];
}

/**
 * Equal weight per team that has a completed post-workshop score.
 * Teams without a score are left out of both the sum and the denominator.
 */
export function contributingHealthAverage(teams: ManagerSummaryTeam[]): number | null {
  const scores = teams.filter((team) => team.hasScore && team.overallHealth != null).map((team) => team.overallHealth as number);
  if (scores.length === 0) return null;
  return scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

export function optInStatusKnown(teams: readonly { healthCheckEnabled?: boolean | null }[]): boolean {
  return teams.every((team) => typeof team.healthCheckEnabled === 'boolean');
}

/**
 * Distinct teams whose current health-check opt-in is explicitly true.
 * Returns null when any team lacks an explicit boolean, so a missing flag
 * is not counted as opted out.
 */
export function countOptedInTeams(teams: readonly { teamId: string; healthCheckEnabled?: boolean | null }[]): number | null {
  if (!optInStatusKnown(teams)) return null;
  const ids = new Set<string>();
  for (const team of teams) {
    if (team.healthCheckEnabled === true) ids.add(team.teamId);
  }
  return ids.size;
}

/** Completed post-workshop sessions. Each session counts once, not once per dimension. */
export function completedSubmissionCount(teams: ManagerSummaryTeam[]): number {
  return teams.reduce((sum, team) => sum + Math.max(0, team.submissionCount), 0);
}

export function healthPercentage(average: number | null): number | null {
  if (average == null) return null;
  return (average / 3) * 100;
}

/**
 * Post Workshop Survey Results cards: worst valid score first, unscored teams last.
 * hasScore is the API's validity flag. A numeric 0 with hasScore false is an absent score,
 * not a health of zero. Ties break by team name, then team id.
 * The returned array is a copy; the input is left in its fetched order.
 */
export function comparePostWorkshopResults(
  a: { teamId: string; teamName: string; hasScore?: boolean; overallHealth: number | null },
  b: { teamId: string; teamName: string; hasScore?: boolean; overallHealth: number | null },
): number {
  const score = (team: { hasScore?: boolean; overallHealth: number | null }): number | null => {
    if (team.hasScore !== true || team.overallHealth == null || Number.isNaN(team.overallHealth)) return null;
    return team.overallHealth;
  };
  const aScore = score(a);
  const bScore = score(b);
  if ((aScore == null) !== (bScore == null)) return aScore == null ? 1 : -1;
  if (aScore != null && bScore != null && aScore !== bScore) return aScore - bScore;
  const byName = a.teamName.localeCompare(b.teamName);
  if (byName !== 0) return byName;
  return a.teamId.localeCompare(b.teamId);
}

export function orderedPostWorkshopResults<T extends {
  teamId: string;
  teamName: string;
  hasScore?: boolean;
  overallHealth: number | null;
}>(teams: readonly T[]): T[] {
  return [...teams].sort(comparePostWorkshopResults);
}

function byRecentSubmission(a: ManagerSummaryTeam, b: ManagerSummaryTeam): number {
  const aTime = a.submittedAt ? Date.parse(a.submittedAt) : Number.NaN;
  const bTime = b.submittedAt ? Date.parse(b.submittedAt) : Number.NaN;
  const aKnown = !Number.isNaN(aTime);
  const bKnown = !Number.isNaN(bTime);
  if (aKnown && bKnown && aTime !== bTime) return bTime - aTime;
  if (aKnown !== bKnown) return aKnown ? -1 : 1;
  const byName = a.teamName.localeCompare(b.teamName);
  if (byName !== 0) return byName;
  return a.teamId.localeCompare(b.teamId);
}

/** One entry per team that has at least one completed post-workshop submission, newest timestamp first. */
export function recentActivity(teams: ManagerSummaryTeam[]): ManagerSummaryTeam[] {
  return teams.filter((team) => team.submissionCount > 0).sort(byRecentSubmission);
}

export type SummaryActivityScope = 'all' | 'optedIn';

/**
 * Every distinct team for a selected Summary activity scope.
 * Returns null when Active Teams cannot be established because opt-in is missing.
 * The input array is not reordered.
 */
export function summaryActivityTeams(
  teams: readonly ManagerSummaryTeam[],
  scope: SummaryActivityScope,
): ManagerSummaryTeam[] | null {
  const unique: ManagerSummaryTeam[] = [];
  const seen = new Set<string>();
  for (const team of teams) {
    if (seen.has(team.teamId)) continue;
    seen.add(team.teamId);
    unique.push(team);
  }
  if (scope === 'optedIn' && !optInStatusKnown(unique)) return null;
  const matched = scope === 'optedIn'
    ? unique.filter((team) => team.healthCheckEnabled === true)
    : unique;
  return [...matched].sort(byRecentSubmission);
}

function periodOrder(a: string, b: string): number {
  const aParsed = parseAssessmentPeriod(a) !== null;
  const bParsed = parseAssessmentPeriod(b) !== null;
  if (aParsed && bParsed) {
    const diff = compareAssessmentPeriods(a, b);
    if (diff !== 0) return diff;
  } else if (aParsed) {
    return -1;
  } else if (bParsed) {
    return 1;
  }
  return a.localeCompare(b);
}

/**
 * Latest four parsed periods that contain at least one score, oldest to newest.
 * Unparsed labels are reported and are not placed in the window.
 */
export function latestPostWorkshopWindow(periods: TrendPeriodScores[], limit = 4): {
  displayed: TrendPeriodScores[];
  skippedUnparsed: string[];
} {
  const skippedUnparsed: string[] = [];
  const usable: TrendPeriodScores[] = [];
  for (const period of periods) {
    if (parseAssessmentPeriod(period.period) === null) {
      skippedUnparsed.push(period.period);
      continue;
    }
    if (Object.values(period.scores).some((score) => score != null)) usable.push(period);
  }
  usable.sort((a, b) => periodOrder(a.period, b.period));
  return {
    displayed: usable.slice(Math.max(0, usable.length - limit)),
    skippedUnparsed,
  };
}

export interface DimensionTrendPoint {
  period: string;
  label: string;
  value: number | null;
}

export interface DimensionTrendCard {
  dimensionId: string;
  name: string;
  points: DimensionTrendPoint[];
  latest: number | null;
  direction: 'up' | 'down' | 'stable';
}

/** Every evaluated period, oldest to newest. This is not limited to the Overview window. */
export function allEvaluatedPeriods(periods: TrendPeriodScores[]): TrendPeriodScores[] {
  const unparsed: TrendPeriodScores[] = [];
  const usable: TrendPeriodScores[] = [];
  for (const period of periods) {
    if (!Object.values(period.scores).some((score) => score != null)) continue;
    if (parseAssessmentPeriod(period.period) === null) unparsed.push(period);
    else usable.push(period);
  }
  usable.sort((a, b) => periodOrder(a.period, b.period));
  return [...usable, ...unparsed];
}

/** One restored sparkline per dimension that has a post-workshop score, across every evaluated period. */
export function dimensionTrendSeries(periods: TrendPeriodScores[]): DimensionTrendCard[] {
  const evaluated = allEvaluatedPeriods(periods);
  return HEALTH_DIMENSIONS.map((dimension) => {
    const points = evaluated.map((period) => ({
      period: period.period,
      label: formatPeriodLabel(period.period) || 'Period not recorded',
      value: period.scores[dimension.id] ?? null,
    }));
    const scored = points.filter((point) => point.value != null && parseAssessmentPeriod(point.period) !== null);
    const latest = scored.length > 0 ? scored[scored.length - 1].value : null;
    const previous = scored.length > 1 ? scored[scored.length - 2].value : latest;
    const direction: DimensionTrendCard['direction'] =
      latest == null || previous == null
        ? 'stable'
        : latest > previous + 0.1
          ? 'up'
          : latest < previous - 0.1
            ? 'down'
            : 'stable';
    return { dimensionId: dimension.id, name: dimension.name, points, latest, direction };
  }).filter((card) => card.points.some((point) => point.value != null));
}

export function groupedTrendBars(periods: TrendPeriodScores[]): {
  bars: TrendBar[];
  legend: { period: string; label: string; color: string }[];
  skippedUnparsed: string[];
} {
  const { displayed, skippedUnparsed } = latestPostWorkshopWindow(periods);
  const periodLabels = describePeriodOptions(displayed.map((period) => period.period));
  const legend = displayed.map((period, index) => ({
    period: period.period,
    label: periodLabels[period.period] ?? formatPeriodLabel(period.period),
    color: TREND_POSITION_COLORS[index],
  }));
  const bars = HEALTH_DIMENSIONS.map((dimension) => ({
    dimensionId: dimension.id,
    dimension: dimension.name,
    periods: displayed.map((period, index) => ({
      period: period.period,
      label: periodLabels[period.period] ?? formatPeriodLabel(period.period),
      score: period.scores[dimension.id] ?? null,
      color: TREND_POSITION_COLORS[index],
    })),
  }));
  return { bars, legend, skippedUnparsed };
}
