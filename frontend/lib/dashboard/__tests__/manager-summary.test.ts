import { describe, expect, it } from 'vitest';
import {
  allEvaluatedPeriods,
  completedSubmissionCount,
  contributingHealthAverage,
  countOptedInTeams,
  dimensionTrendSeries,
  groupedTrendBars,
  healthPercentage,
  ManagerSummaryTeam,
  orderedPostWorkshopResults,
  recentActivity,
  summaryActivityTeams,
  TREND_POSITION_COLORS,
} from '@/lib/dashboard/manager-summary';

function team(partial: Partial<ManagerSummaryTeam> & Pick<ManagerSummaryTeam, 'teamId' | 'teamName'>): ManagerSummaryTeam {
  return {
    submissionCount: 0,
    overallHealth: null,
    hasScore: false,
    dimensions: [],
    ...partial,
  };
}

describe('manager summary calculations', () => {
  it('averages only the teams that completed a post-workshop evaluation', () => {
    const teams = [
      ...Array.from({ length: 12 }, (_, index) => team({ teamId: `idle-${index}`, teamName: `Idle ${index}` })),
      team({ teamId: 'a', teamName: 'A', submissionCount: 1, hasScore: true, overallHealth: 1 }),
      team({ teamId: 'b', teamName: 'B', submissionCount: 1, hasScore: true, overallHealth: 2 }),
      team({ teamId: 'c', teamName: 'C', submissionCount: 1, hasScore: true, overallHealth: 3 }),
    ];
    expect(teams).toHaveLength(15);
    expect(contributingHealthAverage(teams)).toBe(2);
    expect(healthPercentage(2)).toBeCloseTo((2 / 3) * 100);
  });

  it('does not count individual-only or unscored teams, and counts a survey once', () => {
    const teams = [
      team({
        teamId: 'pw',
        teamName: 'Workshop',
        submissionCount: 1,
        hasScore: true,
        overallHealth: 2,
        dimensions: Array.from({ length: 11 }, (_, index) => ({ dimensionId: `d${index}`, avgScore: 2, responseCount: 1 })),
      }),
      team({ teamId: 'none', teamName: 'None' }),
    ];
    expect(completedSubmissionCount(teams)).toBe(1);
    expect(contributingHealthAverage([team({ teamId: 'empty', teamName: 'Empty' })])).toBeNull();
  });

  it('orders activity by submission timestamp and keeps every evaluated team', () => {
    const teams = [
      team({ teamId: 'old', teamName: 'Old', submissionCount: 1, hasScore: true, overallHealth: 1, submittedAt: '2026-01-02T00:00:00Z' }),
      team({ teamId: 'new', teamName: 'New', submissionCount: 1, hasScore: true, overallHealth: 3, submittedAt: '2026-06-01T00:00:00Z' }),
      team({ teamId: 'idle', teamName: 'Idle' }),
    ];
    expect(recentActivity(teams).map((entry) => entry.teamId)).toEqual(['new', 'old']);
  });

  it('lists scored teams worst-first and keeps a newer better score behind a worse one', () => {
    const source = [
      team({ teamId: 'alpha', teamName: 'Alpha', submissionCount: 1, hasScore: true, overallHealth: 2.5, submittedAt: '2024-12-02T00:00:00Z' }),
      team({ teamId: 'beta', teamName: 'Beta', submissionCount: 1, hasScore: true, overallHealth: 1.5, submittedAt: '2024-10-01T00:00:00Z' }),
      team({ teamId: 'none', teamName: 'Unscored', submissionCount: 0, hasScore: false, overallHealth: 0 }),
    ];
    const originalIds = source.map((entry) => entry.teamId);

    expect(orderedPostWorkshopResults(source).map((entry) => entry.teamId)).toEqual(['beta', 'alpha', 'none']);
    expect(source.map((entry) => entry.teamId)).toEqual(originalIds);
    expect(recentActivity(source).map((entry) => entry.teamId)).toEqual(['alpha', 'beta']);
  });

  it('places absent scores last and breaks remaining ties by name then id', () => {
    const source = [
      team({ teamId: 'b', teamName: 'Same', submissionCount: 1, hasScore: true, overallHealth: 2 }),
      team({ teamId: 'zero', teamName: 'Zero', submissionCount: 0, hasScore: false, overallHealth: 0 }),
      team({ teamId: 'a', teamName: 'Same', submissionCount: 1, hasScore: true, overallHealth: 2 }),
      team({ teamId: 'missing', teamName: 'Missing', submissionCount: 0, hasScore: false, overallHealth: null }),
      team({ teamId: 'c', teamName: 'Earlier', submissionCount: 1, hasScore: true, overallHealth: 2 }),
    ];
    const originalIds = source.map((entry) => entry.teamId);

    expect(orderedPostWorkshopResults(source).map((entry) => entry.teamId)).toEqual(['c', 'a', 'b', 'missing', 'zero']);
    expect(source.map((entry) => entry.teamId)).toEqual(originalIds);
  });
});

describe('post-workshop trend window', () => {
  const score = (period: string, value: number) => ({
    period,
    scores: { mission: value },
  });

  it('orders overview periods oldest first and colours bars by that position', () => {
    const chart = groupedTrendBars([
      score('2026 H1', 3),
      score('2024 H2', 1),
      score('2025 H2', 2),
      score('2025 H1', 1),
    ]);
    expect(chart.legend.map((item) => item.period)).toEqual(['2024 H2', '2025 H1', '2025 H2', '2026 H1']);
    expect(chart.legend.map((item) => item.color)).toEqual(['#DC2626', '#2563EB', '#16A34A', '#f97316']);
    expect(chart.bars.find((bar) => bar.dimensionId === 'mission')?.periods.map((item) => [item.period, item.score, item.color])).toEqual([
      ['2024 H2', 1, '#DC2626'],
      ['2025 H1', 1, '#2563EB'],
      ['2025 H2', 2, '#16A34A'],
      ['2026 H1', 3, '#f97316'],
    ]);
    expect(groupedTrendBars([score('2026 H2', 2)]).legend.map((item) => item.color)).toEqual(['#DC2626']);
  });

  it('uses position colours for one through four periods', () => {
    expect(groupedTrendBars([score('2026 H1', 2)]).legend.map((item) => item.color)).toEqual([TREND_POSITION_COLORS[0]]);
    expect(dimensionTrendSeries([score('2026 H1', 2)]).find((card) => card.dimensionId === 'mission')?.points).toHaveLength(1);
    expect(dimensionTrendSeries([score('2026 H1', 1), score('2026 H2', 2)]).find((card) => card.dimensionId === 'mission')?.points).toHaveLength(2);
    expect(dimensionTrendSeries([score('2025 H2', 1), score('2026 H1', 2), score('2026 H2', 3)]).find((card) => card.dimensionId === 'mission')?.points).toHaveLength(3);
    expect(dimensionTrendSeries([
      score('2024 H2', 1),
      score('2025 H1', 1),
      score('2025 H2', 2),
      score('2026 H1', 3),
    ]).find((card) => card.dimensionId === 'mission')?.points).toHaveLength(4);
    expect(groupedTrendBars([score('2026 H1', 1), score('2026 H2', 2)]).legend.map((item) => item.color)).toEqual([
      TREND_POSITION_COLORS[0],
      TREND_POSITION_COLORS[1],
    ]);
    const three = groupedTrendBars([score('2025 H2', 1), score('2026 H1', 2), score('2026 H2', 3)]);
    expect(three.legend.map((item) => item.color)).toEqual(TREND_POSITION_COLORS.slice(0, 3));
    const four = groupedTrendBars([
      score('2024 H2', 1),
      score('2025 H1', 1),
      score('2025 H2', 2),
      score('2026 H1', 3),
    ]);
    expect(four.legend).toHaveLength(4);
    expect(four.bars).toHaveLength(11);
    expect(four.bars[0].periods.filter((bar) => bar.score != null)).toHaveLength(4);
    const plotted = four.bars.reduce((sum, bar) => sum + bar.periods.filter((item) => item.score != null).length, 0);
    expect(plotted).toBe(4);
  });

  it('drops the oldest period when a fifth arrives and does not invent missing scores', () => {
    const window = groupedTrendBars([
      score('2024 H1', 1),
      score('2024 H2', 1),
      score('2025 H1', 2),
      score('2025 H2', 2),
      score('2026 H1', 3),
    ]);
    expect(window.legend.map((item) => item.period)).toEqual(['2024 H2', '2025 H1', '2025 H2', '2026 H1']);
    expect(window.legend.map((item) => item.color)).toEqual([...TREND_POSITION_COLORS]);
    expect(window.bars.find((bar) => bar.dimensionId === 'speed')?.periods.every((item) => item.score == null)).toBe(true);
  });

  it('keeps all five periods on By Dimension while Overview keeps the latest four', () => {
    const periods = [
      score('2024 H1', 1),
      score('2024 H2', 2),
      score('2025 H1', 3),
      score('2025 H2', 2),
      score('2026 H1', 1),
    ];
    const overview = groupedTrendBars(periods);
    const byDimension = dimensionTrendSeries(periods);
    expect(overview.legend.map((item) => item.period)).toEqual(['2024 H2', '2025 H1', '2025 H2', '2026 H1']);
    expect(overview.legend.map((item) => item.color)).toEqual([...TREND_POSITION_COLORS]);
    expect(allEvaluatedPeriods(periods).map((period) => period.period)).toEqual([
      '2024 H1',
      '2024 H2',
      '2025 H1',
      '2025 H2',
      '2026 H1',
    ]);
    expect(byDimension.find((card) => card.dimensionId === 'mission')?.points.map((point) => point.value)).toEqual([1, 2, 3, 2, 1]);
    expect(byDimension.find((card) => card.dimensionId === 'speed')).toBeUndefined();
    expect(byDimension.some((card) => card.points.some((point) => point.value === 0))).toBe(false);
  });

  it('returns no dimension cards when every score is missing', () => {
    expect(dimensionTrendSeries([])).toEqual([]);
    expect(dimensionTrendSeries([{ period: '2026 H1', scores: { mission: null } }])).toEqual([]);
  });

  it('reports an unparsed period instead of sorting it into the window', () => {
    const window = groupedTrendBars([score('2026 H1', 2), { period: 'not-a-period', scores: { mission: 3 } }]);
    expect(window.legend.map((item) => item.period)).toEqual(['2026 H1']);
    expect(window.skippedUnparsed).toEqual(['not-a-period']);
  });
});

describe('summaryActivityTeams', () => {
  it('lists every distinct matching team, including teams with no submission', () => {
    const teams = [
      team({ teamId: 'cedar', teamName: 'Cedar', healthCheckEnabled: true, hasScore: true, overallHealth: 3, submissionCount: 1, submittedAt: '2026-02-01T00:00:00Z' }),
      team({ teamId: 'maple', teamName: 'Maple', healthCheckEnabled: true, hasScore: false, submissionCount: 0 }),
      team({ teamId: 'cedar', teamName: 'Cedar duplicate', healthCheckEnabled: true, hasScore: true, overallHealth: 3, submissionCount: 1 }),
      team({ teamId: 'birch', teamName: 'Birch', healthCheckEnabled: false, hasScore: true, overallHealth: 1, submissionCount: 1, submittedAt: '2026-03-01T00:00:00Z' }),
    ];
    const original = teams.map((entry) => entry.teamId);
    expect(summaryActivityTeams(teams, 'all')?.map((entry) => entry.teamId)).toEqual(['birch', 'cedar', 'maple']);
    expect(summaryActivityTeams(teams, 'optedIn')?.map((entry) => entry.teamId)).toEqual(['cedar', 'maple']);
    expect(recentActivity([...teams]).map((entry) => entry.teamId)).toEqual(['birch', 'cedar', 'cedar']);
    expect(teams.map((entry) => entry.teamId)).toEqual(original);
  });

  it('returns null instead of a partial opted-in list when a flag is missing', () => {
    const teams = [
      team({ teamId: 'cedar', teamName: 'Cedar', healthCheckEnabled: true }),
      team({ teamId: 'birch', teamName: 'Birch' }),
    ];
    expect(summaryActivityTeams(teams, 'optedIn')).toBeNull();
    expect(summaryActivityTeams(teams, 'all')?.map((entry) => entry.teamId)).toEqual(['birch', 'cedar']);
  });
});

describe('countOptedInTeams', () => {
  it('counts distinct explicitly opted-in teams, including teams with no score', () => {
    const teams = [
      team({ teamId: 'cedar', teamName: 'Cedar', healthCheckEnabled: true, hasScore: true, overallHealth: 3, submissionCount: 1 }),
      team({ teamId: 'maple', teamName: 'Maple', healthCheckEnabled: true, hasScore: false, submissionCount: 1 }),
      team({ teamId: 'cedar', teamName: 'Cedar', healthCheckEnabled: true, hasScore: true, overallHealth: 3, submissionCount: 1 }),
      team({ teamId: 'birch', teamName: 'Birch', healthCheckEnabled: false, hasScore: true, overallHealth: 1, submissionCount: 1 }),
    ];
    expect(countOptedInTeams(teams)).toBe(2);
  });

  it('returns null when any team omits the opt-in flag', () => {
    expect(countOptedInTeams([
      team({ teamId: 'cedar', teamName: 'Cedar', healthCheckEnabled: true }),
      team({ teamId: 'birch', teamName: 'Birch' }),
    ])).toBeNull();
    expect(countOptedInTeams([
      team({ teamId: 'birch', teamName: 'Birch', healthCheckEnabled: null }),
    ])).toBeNull();
  });
});
