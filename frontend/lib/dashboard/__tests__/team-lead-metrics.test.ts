import { describe, expect, it } from 'vitest';
import { HEALTH_DIMENSIONS } from '@/lib/data';
import { dimensionTrendSeries, groupedTrendBars, TREND_POSITION_COLORS } from '@/lib/dashboard/manager-summary';
import {
  ALL_PERIODS,
  DashboardSubmission,
  SurveyKind,
  averageScores,
  currentHalfYear,
  dashboardPeriodOptions,
  equalPeriodAverages,
  individualPeriodGroups,
  newestPeriodGroupsFirst,
  parseDashboardResponses,
  postWorkshopTrendRows,
  responseDistribution,
} from '@/lib/dashboard/team-lead-metrics';

const dimensions = HEALTH_DIMENSIONS.map((dimension) => ({ id: dimension.id, name: dimension.name }));

function submission(
  id: string,
  surveyType: SurveyKind,
  period: string,
  scores: { dimensionId: string; score: number; comment?: string }[],
  userName = 'Member',
): DashboardSubmission {
  return {
    sessionId: id,
    userId: id,
    userName,
    date: '2026-03-15T00:00:00Z',
    surveyType,
    assessmentPeriod: period,
    responses: scores.map((score) => ({
      dimensionId: score.dimensionId,
      score: score.score,
      trend: 'stable',
      comment: score.comment ?? '',
    })),
  };
}

function allDimensions(score: number) {
  return HEALTH_DIMENSIONS.map((dimension) => ({ dimensionId: dimension.id, score }));
}

function uneven(surveyType: SurveyKind, idPrefix: string): DashboardSubmission[] {
  const rows: DashboardSubmission[] = [];
  for (let index = 0; index < 2; index += 1) {
    rows.push(submission(`${idPrefix}-h1-${index}`, surveyType, '2026 H1', allDimensions(1)));
  }
  for (let index = 0; index < 8; index += 1) {
    rows.push(submission(`${idPrefix}-h2-${index}`, surveyType, '2026 H2', allDimensions(3)));
  }
  return rows;
}

describe('equal-period radar averages', () => {
  it('weights each period equally for every dimension in both survey types', () => {
    for (const surveyType of ['individual', 'post_workshop'] as const) {
      const averages = equalPeriodAverages(uneven(surveyType, surveyType), surveyType, dimensions);
      expect(averages).toHaveLength(11);
      for (const average of averages) {
        expect(average.averageScore).toBe(2);
        expect(average.periodCount).toBe(2);
        expect(average.averageScore).not.toBeCloseTo(2.6);
      }
    }
  });

  it('does not let the other survey type change the result', () => {
    const individual = uneven('individual', 'ind');
    const workshop = uneven('post_workshop', 'pw').map((row) => ({
      ...row,
      responses: row.responses.map((response) => ({ ...response, score: 3 })),
    }));
    const averages = equalPeriodAverages([...individual, ...workshop], 'individual', dimensions);
    expect(averages.every((average) => average.averageScore === 2)).toBe(true);
    const workshopAverages = equalPeriodAverages([...individual, ...workshop], 'post_workshop', dimensions);
    expect(workshopAverages.every((average) => average.averageScore === 2)).toBe(false);
  });

  it('omits a missing dimension score instead of treating it as zero', () => {
    const rows = [
      submission('a', 'individual', '2026 H1', [{ dimensionId: 'mission', score: 1 }]),
      submission('b', 'individual', '2026 H1', [{ dimensionId: 'value', score: 3 }]),
    ];
    const averages = equalPeriodAverages(rows, 'individual', dimensions);
    expect(averages.find((average) => average.dimensionId === 'mission')?.averageScore).toBe(1);
    expect(averages.find((average) => average.dimensionId === 'value')?.averageScore).toBe(3);
    expect(averages.find((average) => average.dimensionId === 'speed')?.averageScore).toBeNull();
  });

  it('keeps a monthly period in the all-period average when that period is hidden from the dropdown', () => {
    const rows = [
      submission('month', 'individual', '2026 Dec', [{ dimensionId: 'mission', score: 1 }]),
      submission('half', 'individual', '2026 H2', [{ dimensionId: 'mission', score: 3 }]),
    ];
    expect(equalPeriodAverages(rows, 'individual', dimensions).find((average) => average.dimensionId === 'mission')?.averageScore).toBe(2);
    expect(dashboardPeriodOptions(['2026 H1', '2026 Dec', '2026'], new Date(2026, 11, 22))).not.toContain('2026 Dec');
  });
});

describe('response distribution', () => {
  const rows = [
    ...['Ann', 'Ben', 'Cara', 'Dan', 'Lead'].map((name, index) =>
      submission(`ind-${index}`, 'individual', '2026 H1', allDimensions(3), name)),
    submission('pw', 'post_workshop', '2026 H1', allDimensions(1), 'Workshop'),
    submission('other', 'individual', '2026 H2', allDimensions(1), 'Later'),
  ];

  it('counts five individual submissions and one post-workshop submission separately', () => {
    const individual = responseDistribution(rows, 'individual', '2026 H1', dimensions);
    expect(individual.submissionCount).toBe(5);
    expect(individual.rows.every((row) => row.green === 5 && row.total === 5)).toBe(true);

    const workshop = responseDistribution(rows, 'post_workshop', '2026 H1', dimensions);
    expect(workshop.submissionCount).toBe(1);
    expect(workshop.rows.every((row) => row.red === 1 && row.total === 1 && row.green === 0)).toBe(true);
  });

  it('uses the selected period and does not substitute the other survey type when that period is empty', () => {
    const emptyWorkshop = responseDistribution(rows, 'post_workshop', '2026 H2', dimensions);
    expect(emptyWorkshop.submissionCount).toBe(0);
    expect(emptyWorkshop.rows).toEqual([]);
    const laterIndividuals = responseDistribution(rows, 'individual', '2026 H2', dimensions);
    expect(laterIndividuals.submissionCount).toBe(1);
  });
});

describe('individual period groups', () => {
  const rows = [
    submission('h1-a', 'individual', '2026 H1', [{ dimensionId: 'mission', score: 1 }], 'Ann'),
    submission('h1-b', 'individual', '2026 H1', [{ dimensionId: 'mission', score: 3 }], 'Ben'),
    submission('h2', 'individual', '2026 H2', [{ dimensionId: 'mission', score: 3 }], 'Cara'),
    submission('pw', 'post_workshop', '2026 H1', [{ dimensionId: 'mission', score: 1 }], 'Workshop'),
  ];

  it('excludes post-workshop submissions and averages each period on its own', () => {
    const groups = individualPeriodGroups(rows, ALL_PERIODS);
    expect(groups.map((group) => group.period)).toEqual(['2026 H1', '2026 H2']);
    expect(groups.every((group) => group.submissions.every((item) => item.surveyType === 'individual'))).toBe(true);
    expect(averageScores(groups[0].submissions, 'mission')).toBe(2);
    expect(averageScores(groups[1].submissions, 'mission')).toBe(3);
    expect(averageScores(groups.flatMap((group) => group.submissions), 'mission')).not.toBe(averageScores(groups[0].submissions, 'mission'));
  });

  it('returns only the selected period', () => {
    const groups = individualPeriodGroups(rows, '2026 H2');
    expect(groups).toHaveLength(1);
    expect(groups[0].submissions.map((item) => item.userName)).toEqual(['Cara']);
  });

  it('lists All periods newest half-year first without reordering a single period or the shared groups', () => {
    const rows = [
      submission('old-late-date', 'individual', '2025 H1', [{ dimensionId: 'mission', score: 1 }], 'Old'),
      submission('newest-b', 'individual', '2026 H2', [{ dimensionId: 'mission', score: 2 }], 'Ben'),
      submission('mid', 'individual', '2024 - 1st Half', [{ dimensionId: 'mission', score: 2 }], 'Legacy'),
      submission('newest-a', 'individual', '2026 H2', [{ dimensionId: 'mission', score: 3 }], 'Ann'),
      submission('h1-2026', 'individual', '2026 H1', [{ dimensionId: 'mission', score: 2 }], 'H1'),
      submission('h2-2025', 'individual', '2025 H2', [{ dimensionId: 'mission', score: 2 }], 'H2'),
      submission('blank', 'individual', 'not-a-period', [{ dimensionId: 'mission', score: 1 }], 'Unread'),
    ];
    rows[0].date = '2026-12-01T00:00:00Z';
    rows[1].date = '2024-01-01T00:00:00Z';

    const grouped = individualPeriodGroups(rows, ALL_PERIODS);
    const originalOrder = grouped.map((group) => group.period);
    const newestFirst = newestPeriodGroupsFirst(grouped);

    expect(newestFirst.map((group) => group.period)).toEqual([
      '2026 H2',
      '2026 H1',
      '2025 H2',
      '2025 H1',
      '2024 - 1st Half',
      'not-a-period',
    ]);
    expect(newestFirst[0].submissions.map((item) => item.userName)).toEqual(['Ben', 'Ann']);
    expect(grouped.map((group) => group.period)).toEqual(originalOrder);
    expect(originalOrder).toEqual(['2024 - 1st Half', '2025 H1', '2025 H2', '2026 H1', '2026 H2', 'not-a-period']);

    const selected = individualPeriodGroups(rows, '2025 H1');
    expect(selected.map((group) => group.period)).toEqual(['2025 H1']);
    expect(selected[0].submissions.map((item) => item.userName)).toEqual(['Old']);
  });
});

describe('post-workshop trends', () => {
  it('plots post-workshop periods only and leaves missing scores empty', () => {
    const rows = [
      submission('ind', 'individual', '2025 H2', allDimensions(1)),
      submission('pw-h1', 'post_workshop', '2026 H1', [{ dimensionId: 'mission', score: 2 }]),
      submission('pw-h2', 'post_workshop', '2026 H2', [{ dimensionId: 'mission', score: 3 }]),
    ];
    const trends = postWorkshopTrendRows(rows, dimensions);
    expect(trends.map((row) => row.period)).toEqual(['2026 H1', '2026 H2']);
    expect(trends[0].values.mission).toBe(2);
    expect(trends[0].label).toBe('H1 2026');
    expect(trends[0].values.speed).toBeNull();
    expect(trends.some((row) => Object.values(row.values).includes(0))).toBe(false);
  });

  it('keeps only that pod’s post-workshop periods in the shared four-period window', () => {
    const periods = [
      ['2024 H1', 1],
      ['2024 H2', 2],
      ['2025 H1', 3],
      ['2025 H2', 2],
      ['2026 H1', 1],
    ] as const;
    const rows = [
      submission('ind-only', 'individual', '2023 H2', [{ dimensionId: 'mission', score: 1 }]),
      ...periods.map(([period, score], index) => submission(`pw-${index}`, 'post_workshop', period, [{ dimensionId: 'mission', score }])),
    ];
    const periodsForChart = postWorkshopTrendRows(rows, dimensions).map((row) => ({
      period: row.period,
      scores: row.values,
    }));
    const chart = groupedTrendBars(periodsForChart);
    const byDimension = dimensionTrendSeries(periodsForChart);
    expect(chart.legend.map((item) => item.period)).toEqual(['2024 H2', '2025 H1', '2025 H2', '2026 H1']);
    expect(chart.legend.map((item) => item.color)).toEqual([...TREND_POSITION_COLORS]);
    expect(chart.bars.find((bar) => bar.dimensionId === 'mission')?.periods.map((item) => item.score)).toEqual([2, 3, 2, 1]);
    expect(byDimension.find((card) => card.dimensionId === 'mission')?.points.map((point) => point.period)).toEqual([
      '2024 H1',
      '2024 H2',
      '2025 H1',
      '2025 H2',
      '2026 H1',
    ]);
    expect(byDimension.some((card) => card.points.some((point) => point.period === '2023 H2'))).toBe(false);
  });
});

describe('half-year period defaults', () => {
  it('selects H1 from January through June and H2 from July through December', () => {
    expect(currentHalfYear(new Date(2026, 11, 22))).toBe('2026 H2');
    expect(currentHalfYear(new Date(2026, 0, 1))).toBe('2026 H1');
    expect(currentHalfYear(new Date(2026, 5, 30))).toBe('2026 H1');
    expect(currentHalfYear(new Date(2026, 6, 1))).toBe('2026 H2');
    expect(currentHalfYear(new Date(2027, 0, 15))).toBe('2027 H1');
  });

  it('keeps the current half-year and older half-year periods, including an empty current half', () => {
    const options = dashboardPeriodOptions(['2025 H2', '2024 - 1st Half', '2026 Mar', '2026'], new Date(2026, 11, 22));
    expect(options[0]).toBe('2026 H2');
    expect(options).toContain('2025 H2');
    expect(options).toContain('2024 - 1st Half');
    expect(options).not.toContain('2026 Mar');
    expect(options).not.toContain('2026');
    expect(dashboardPeriodOptions([], new Date(2026, 11, 22))).toEqual(['2026 H2']);
  });
});

describe('parseDashboardResponses', () => {
  it('rejects an incomplete payload and an unknown survey type', () => {
    expect(() => parseDashboardResponses({})).toThrow(/responses/);
    expect(() => parseDashboardResponses({ responses: [{ sessionId: 's', surveyType: 'other', dimensions: [] }] })).toThrow(/survey type/);
  });

  it('drops a score outside 1–3 instead of coercing it to zero', () => {
    const parsed = parseDashboardResponses({
      responses: [{
        sessionId: 's',
        surveyType: 'individual',
        assessmentPeriod: '2026 H1',
        dimensions: [
          { dimensionId: 'mission', score: 0 },
          { dimensionId: 'value', score: 2 },
        ],
      }],
    });
    expect(parsed[0].responses.map((response) => response.dimensionId)).toEqual(['value']);
  });
});
