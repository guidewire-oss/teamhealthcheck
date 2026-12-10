/**
 * Per-tab calculations for the Team Lead dashboard.
 *
 * The period dropdown offers half-year periods only. Sessions stored under any
 * other period string (monthly, yearly, quarterly, or blank) stay in all-period
 * calculations unchanged. Nothing here rewrites a stored period.
 */

import {
  compareAssessmentPeriods,
  describePeriodOptions,
  formatPeriodLabel,
  getAssessmentPeriod,
  parseAssessmentPeriod,
} from '@/lib/assessment-period';

export type SurveyKind = 'individual' | 'post_workshop';

/** Sentinel for the Individual Responses "All periods" choice. */
export const ALL_PERIODS = 'all';

export interface DimensionRef {
  id: string;
  name: string;
}

export interface DimensionResponse {
  dimensionId: string;
  score: number;
  trend: string;
  comment: string;
}

export interface DashboardSubmission {
  sessionId: string;
  userId: string;
  userName: string;
  date: string;
  surveyType: SurveyKind;
  /** Stored assessment period. Empty when the session has none. */
  assessmentPeriod: string;
  responses: DimensionResponse[];
}

export interface DimensionAverage {
  dimensionId: string;
  dimension: string;
  /** Null when the dimension has no valid score in any period. Never zero-filled. */
  averageScore: number | null;
  periodCount: number;
}

export interface DistributionDimension {
  dimensionId: string;
  dimension: string;
  red: number;
  yellow: number;
  green: number;
  total: number;
  greenPct: number;
  yellowPct: number;
  redPct: number;
  healthScore: number | null;
}

export interface DistributionResult {
  submissionCount: number;
  rows: DistributionDimension[];
}

export interface PeriodGroup {
  period: string;
  submissions: DashboardSubmission[];
}

export interface TrendRow {
  period: string;
  label: string;
  values: Record<string, number | null>;
}

export function isValidScore(score: number): boolean {
  return Number.isInteger(score) && score >= 1 && score <= 3;
}

export function surveyTypeLabel(surveyType: SurveyKind): string {
  return surveyType === 'post_workshop' ? 'Post-workshop' : 'Individual';
}

/** Half-year containing `date`. January–June is H1; July–December is H2. */
export function currentHalfYear(date: Date = new Date()): string {
  return getAssessmentPeriod(date, 'half-yearly');
}

/**
 * Options for the Team Lead period dropdown.
 * Current half-year is always present, even when it has no submissions.
 * Older half-year and legacy half-year strings from the API stay selectable.
 * Monthly, yearly, and quarterly strings are omitted here and are not deleted.
 */
export function dashboardPeriodOptions(apiPeriods: string[], now: Date = new Date()): string[] {
  const current = currentHalfYear(now);
  const kept = apiPeriods.filter((period) => {
    const parsed = parseAssessmentPeriod(period);
    return parsed?.type === 'half-yearly' || parsed?.type === 'legacy';
  });
  const unique = new Set<string>([current, ...kept]);
  return [...unique].sort((a, b) => comparePeriodsAscending(b, a));
}

export function comparePeriodsAscending(a: string, b: string): number {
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

export function periodHeading(period: string, siblingPeriods: string[]): string {
  if (!period) return 'Period not recorded';
  const labels = describePeriodOptions(siblingPeriods.filter((value) => value));
  return labels[period] ?? formatPeriodLabel(period);
}

export function scoreBandLabel(avg: number): string {
  if (avg >= 2.7) return 'Excellent';
  if (avg >= 2.3) return 'Good';
  if (avg >= 1.7) return 'Fair';
  return 'Poor';
}

function scoreFor(submission: DashboardSubmission, dimensionId: string): number | null {
  const found = submission.responses.find((response) => response.dimensionId === dimensionId);
  if (!found || !isValidScore(found.score)) return null;
  return found.score;
}

export function averageScores(submissions: DashboardSubmission[], dimensionId: string): number | null {
  const scores: number[] = [];
  for (const submission of submissions) {
    const score = scoreFor(submission, dimensionId);
    if (score !== null) scores.push(score);
  }
  if (scores.length === 0) return null;
  return scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

/**
 * All-period radar value for one survey type.
 * Each period's mean of valid scores is weighted equally, then those means are averaged.
 * Periods with no valid score for the dimension are left out, not treated as zero.
 */
export function equalPeriodAverages(
  submissions: DashboardSubmission[],
  surveyType: SurveyKind,
  dimensions: DimensionRef[],
): DimensionAverage[] {
  const scoped = submissions.filter((submission) => submission.surveyType === surveyType);
  return dimensions.map((dimension) => {
    const byPeriod = new Map<string, number[]>();
    for (const submission of scoped) {
      const score = scoreFor(submission, dimension.id);
      if (score === null) continue;
      const list = byPeriod.get(submission.assessmentPeriod);
      if (list) list.push(score);
      else byPeriod.set(submission.assessmentPeriod, [score]);
    }
    const periodAverages: number[] = [];
    for (const scores of byPeriod.values()) {
      periodAverages.push(scores.reduce((sum, score) => sum + score, 0) / scores.length);
    }
    if (periodAverages.length === 0) {
      return { dimensionId: dimension.id, dimension: dimension.name, averageScore: null, periodCount: 0 };
    }
    const averageScore = periodAverages.reduce((sum, value) => sum + value, 0) / periodAverages.length;
    return {
      dimensionId: dimension.id,
      dimension: dimension.name,
      averageScore,
      periodCount: periodAverages.length,
    };
  });
}

/** One assessment period and one survey type. Counts are response counts, not zero-filled dimensions. */
export function responseDistribution(
  submissions: DashboardSubmission[],
  surveyType: SurveyKind,
  period: string,
  dimensions: DimensionRef[],
): DistributionResult {
  const scoped = submissions.filter(
    (submission) => submission.surveyType === surveyType && submission.assessmentPeriod === period,
  );
  const rows = dimensions
    .map((dimension) => {
      let red = 0;
      let yellow = 0;
      let green = 0;
      for (const submission of scoped) {
        const score = scoreFor(submission, dimension.id);
        if (score === 1) red += 1;
        else if (score === 2) yellow += 1;
        else if (score === 3) green += 1;
      }
      const total = red + yellow + green;
      return {
        dimensionId: dimension.id,
        dimension: dimension.name,
        red,
        yellow,
        green,
        total,
        greenPct: total > 0 ? (green / total) * 100 : 0,
        yellowPct: total > 0 ? (yellow / total) * 100 : 0,
        redPct: total > 0 ? (red / total) * 100 : 0,
        healthScore: total > 0 ? (green * 3 + yellow * 2 + red) / total : null,
      };
    })
    .filter((row) => row.total > 0);
  return { submissionCount: scoped.length, rows };
}

export function groupByPeriod(submissions: DashboardSubmission[]): PeriodGroup[] {
  const groups = new Map<string, DashboardSubmission[]>();
  for (const submission of submissions) {
    const list = groups.get(submission.assessmentPeriod);
    if (list) list.push(submission);
    else groups.set(submission.assessmentPeriod, [submission]);
  }
  return [...groups.keys()]
    .sort(comparePeriodsAscending)
    .map((period) => ({ period, submissions: groups.get(period) ?? [] }));
}

/** Individual surveys only. `period` is a stored period or ALL_PERIODS. */
export function individualPeriodGroups(submissions: DashboardSubmission[], period: string): PeriodGroup[] {
  const individual = submissions.filter((submission) => submission.surveyType === 'individual');
  const scoped = period === ALL_PERIODS
    ? individual
    : individual.filter((submission) => submission.assessmentPeriod === period);
  return groupByPeriod(scoped);
}

/**
 * Newest assessment period first for Individual Responses when every period is shown.
 * Copies the group list. groupByPeriod stays oldest-first for trends and the workbook.
 */
export function newestPeriodGroupsFirst(groups: PeriodGroup[]): PeriodGroup[] {
  return [...groups].sort((a, b) => {
    const aParsed = parseAssessmentPeriod(a.period) !== null;
    const bParsed = parseAssessmentPeriod(b.period) !== null;
    if (aParsed !== bParsed) return aParsed ? -1 : 1;
    return comparePeriodsAscending(b.period, a.period);
  });
}

/**
 * Post-workshop sessions across every stored period.
 * Periods that have no post-workshop scores are absent. A missing dimension is null, not zero.
 */
export function postWorkshopTrendRows(
  submissions: DashboardSubmission[],
  dimensions: DimensionRef[],
): TrendRow[] {
  return groupByPeriod(submissions.filter((submission) => submission.surveyType === 'post_workshop'))
    .map((group) => {
      const values: Record<string, number | null> = {};
      for (const dimension of dimensions) {
        values[dimension.id] = averageScores(group.submissions, dimension.id);
      }
      const label = formatPeriodLabel(group.period);
      return {
        period: group.period,
        label: label || 'Period not recorded',
        values,
      };
    })
    .filter((row) => Object.values(row.values).some((value) => value !== null));
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Dashboard payload is missing ${label}`);
  }
  return value;
}

/** Parses the individual-responses payload. Throws when the payload is incomplete. */
export function parseDashboardResponses(payload: unknown): DashboardSubmission[] {
  if (!payload || typeof payload !== 'object' || !('responses' in payload)) {
    throw new Error('Dashboard payload is missing responses');
  }
  const responses = (payload as { responses: unknown }).responses;
  if (!Array.isArray(responses)) {
    throw new Error('Dashboard payload responses is not a list');
  }

  return responses.map((row, index) => {
    if (!row || typeof row !== 'object') {
      throw new Error(`Dashboard response ${index + 1} is invalid`);
    }
    const record = row as Record<string, unknown>;
    const sessionId = requireString(record.sessionId, `session id on response ${index + 1}`);
    if (record.surveyType !== 'individual' && record.surveyType !== 'post_workshop') {
      throw new Error(`Unexpected survey type on session ${sessionId}`);
    }
    if (!Array.isArray(record.dimensions)) {
      throw new Error(`Session ${sessionId} is missing dimensions`);
    }
    const parsedDimensions: DimensionResponse[] = [];
    for (const dimension of record.dimensions) {
      if (!dimension || typeof dimension !== 'object') {
        throw new Error(`Session ${sessionId} has an invalid dimension`);
      }
      const dimensionRecord = dimension as Record<string, unknown>;
      const dimensionId = requireString(dimensionRecord.dimensionId, `dimension id on session ${sessionId}`);
      if (typeof dimensionRecord.score !== 'number') {
        throw new Error(`Session ${sessionId} has a non-numeric score for ${dimensionId}`);
      }
      if (!isValidScore(dimensionRecord.score)) continue;
      parsedDimensions.push({
        dimensionId,
        score: dimensionRecord.score,
        trend: typeof dimensionRecord.trend === 'string' ? dimensionRecord.trend : '',
        comment: typeof dimensionRecord.comment === 'string' ? dimensionRecord.comment : '',
      });
    }
    return {
      sessionId,
      userId: typeof record.userId === 'string' ? record.userId : '',
      userName: typeof record.userName === 'string' ? record.userName : '',
      date: typeof record.date === 'string' ? record.date : '',
      surveyType: record.surveyType,
      assessmentPeriod: typeof record.assessmentPeriod === 'string' ? record.assessmentPeriod : '',
      responses: parsedDimensions,
    };
  });
}
