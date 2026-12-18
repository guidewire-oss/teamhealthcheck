import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as XLSX from 'xlsx';
import ManagerPage from '../page';
import { getCurrentUser, authenticatedFetch } from '@/lib/auth';
import { getAssessmentPeriods } from '@/lib/api/health-checks';
import { listActionItems, listManagerTeamsActionSummary } from '@/lib/api/action-items';
import { formatPeriodLabel } from '@/lib/assessment-period';
import { currentHalfYear } from '@/lib/dashboard/team-lead-metrics';

const { router, downloadStyledWorkbook } = vi.hoisted(() => ({
  router: { push: vi.fn() },
  downloadStyledWorkbook: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
}));

vi.mock('@/lib/dashboard/styled-workbook', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/dashboard/styled-workbook')>();
  return { ...actual, downloadStyledWorkbook };
});

vi.mock('@/lib/auth', () => ({
  getCurrentUser: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
  authenticatedFetch: vi.fn(),
}));

vi.mock('@/lib/api/health-checks', () => ({
  getAssessmentPeriods: vi.fn(),
}));

vi.mock('@/lib/api/action-items', () => ({
  listManagerTeamsActionSummary: vi.fn(),
  listActionItems: vi.fn(),
}));

const mockUser = {
  id: 'user-1',
  username: 'manager1',
  name: 'Test Manager',
  fullName: 'Test Manager',
  hierarchyLevel: 'level-3',
  hierarchyLevelId: 'level-3',
  teamIds: ['team-1'],
};

const dashboardResponse = {
  managerId: 'user-1',
  teams: [
    {
      teamId: 'team-1',
      teamName: 'Team Alpha',
      overallHealth: 2.5,
      hasScore: true,
      submissionCount: 5,
      dimensions: [],
    },
  ],
  totalTeams: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem('onboarding_complete:user-1', 'true');

  (getCurrentUser as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockUser);
  (getAssessmentPeriods as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (listManagerTeamsActionSummary as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);

  (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
    if (url.includes('/subordinates')) {
      return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
    }
    if (url.includes('/teams/health')) {
      return Promise.resolve({ ok: true, json: async () => dashboardResponse });
    }
    if (url.includes('/dashboard/trends')) {
      return Promise.resolve({ ok: true, json: async () => ({ periods: [], dimensions: [] }) });
    }
    if (url.includes('/dashboard/radar')) {
      return Promise.resolve({ ok: true, json: async () => ({ dimensions: [], completedPeriods: [] }) });
    }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  });

  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({}),
  }) as unknown as typeof fetch;
});

describe('ManagerPage tab labels', () => {
  it('renders the renamed tabs and not the old labels', async () => {
    render(<ManagerPage />);

    expect(await screen.findByRole('button', { name: 'Post Workshop Survey Results' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hierarchy View' })).toBeInTheDocument();

    expect(screen.queryByText('Team Cards')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Individual Survey Summary' })).not.toBeInTheDocument();
  });

  it('shows the organization hierarchy content when Hierarchy View is selected', async () => {
    const user = userEvent.setup();
    render(<ManagerPage />);

    const tab = await screen.findByRole('button', { name: 'Hierarchy View' });
    await user.click(tab);

    expect(await screen.findByText('Organization Hierarchy')).toBeInTheDocument();
    expect(screen.getByTestId('hierarchy-tree')).toBeInTheDocument();
  });

  it('shows team health data under Team Cards by default', async () => {
    render(<ManagerPage />);

    expect(await screen.findByText('Team Alpha')).toBeInTheDocument();
  });

  it('orders post-workshop cards worst health first and leaves the fetched array alone', async () => {
    const teams = [
      { teamId: 'alpha', teamName: 'Alpha', overallHealth: 2.5, hasScore: true, submissionCount: 1, submittedAt: '2024-12-02T00:00:00Z', dimensions: [] },
      { teamId: 'beta', teamName: 'Beta', overallHealth: 1.5, hasScore: true, submissionCount: 1, submittedAt: '2024-10-01T00:00:00Z', dimensions: [] },
      { teamId: 'none', teamName: 'Unscored', overallHealth: 0, hasScore: false, submissionCount: 0, dimensions: [] },
    ];
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/subordinates')) {
        return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
      }
      if (url.includes('/teams/health')) {
        return Promise.resolve({ ok: true, json: async () => ({ managerId: 'user-1', teams, totalTeams: teams.length }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    render(<ManagerPage />);

    const cards = await screen.findAllByTestId('team-health-card');
    expect(cards.map((card) => within(card).getByTestId('team-name').textContent)).toEqual(['Beta', 'Alpha', 'Unscored']);
    expect(teams.map((team) => team.teamId)).toEqual(['alpha', 'beta', 'none']);
  });

  it('keeps score bands on every tab and preserves each period selection', async () => {
    (getAssessmentPeriods as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(['2025 H2', '2026 H1']);
    const user = userEvent.setup();
    render(<ManagerPage />);

    const legend = await screen.findByTestId('score-band-legend');
    const sharedPeriod = await within(legend).findByTestId('period-filter');
    expect(within(legend).getByText('Score bands:').compareDocumentPosition(sharedPeriod) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(legend.className).toContain('flex-wrap');
    expect(sharedPeriod.parentElement).toHaveClass('ml-auto', 'max-w-full', 'flex-wrap');
    expect(screen.getAllByTestId('period-filter')).toHaveLength(1);
    await user.selectOptions(sharedPeriod, '2025 H2');

    await user.click(screen.getByTestId('radar-tab'));
    expect(within(screen.getByTestId('score-band-legend')).getByTestId('period-filter')).toHaveValue('2025 H2');

    await user.click(screen.getByTestId('comparison-tab'));
    expect(within(screen.getByTestId('score-band-legend')).getByTestId('period-filter')).toHaveValue('2025 H2');
    expect(within(screen.getByTestId('period-filter')).getByRole('option', { name: 'All Periods' })).toBeInTheDocument();

    await user.click(screen.getByTestId('trends-tab'));
    expect(screen.getByTestId('score-band-legend')).toBeInTheDocument();
    expect(screen.getByText('Filter by team:')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'All Teams' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();
    expect(screen.queryByTestId('summary-period-filter')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Team Alpha' }));
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();
    await user.click(await screen.findByTestId('trends-overview-btn'));
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('trends-dimensions-btn'));
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('hierarchy-tab'));
    expect(screen.getByRole('heading', { name: 'Organization Hierarchy' })).toBeInTheDocument();
    expect(screen.getByTestId('score-band-legend')).toBeInTheDocument();
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('manager-actions-tab'));
    expect(screen.getByTestId('score-band-legend')).toBeInTheDocument();
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();
    expect(screen.queryByTestId('summary-period-filter')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('summary-tab'));
    const summaryPeriod = within(screen.getByTestId('score-band-legend')).getByTestId('summary-period-filter');
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();
    expect(within(summaryPeriod).queryByRole('option', { name: 'All Periods' })).not.toBeInTheDocument();
    expect(await within(summaryPeriod).findByRole('option', { name: 'H1 2026' })).toBeInTheDocument();
    const originalSummary = (summaryPeriod as HTMLSelectElement).value;
    await user.selectOptions(summaryPeriod, '2026 H1');
    expect(originalSummary).not.toBe('2026 H1');
    expect(summaryPeriod).toHaveValue('2026 H1');

    await user.click(screen.getByRole('button', { name: 'Post Workshop Survey Results' }));
    expect(screen.getByTestId('period-filter')).toHaveValue('2025 H2');
    await user.click(screen.getByTestId('summary-tab'));
    expect(screen.getByTestId('summary-period-filter')).toHaveValue('2026 H1');
    await user.click(screen.getByTestId('trends-tab'));
    await user.click(screen.getByRole('button', { name: 'Post Workshop Survey Results' }));
    expect(screen.getByTestId('period-filter')).toHaveValue('2025 H2');
  });

  it('hides Improving, Stable, and Declining labels on By Dimension cards', async () => {
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/dashboard/trends')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            periods: ['2026 H1', '2026 H2'],
            dimensions: [
              { dimensionId: 'mission', scores: [1, 3] },
              { dimensionId: 'value', scores: [3, 1] },
              { dimensionId: 'speed', scores: [2, 2] },
            ],
          }),
        });
      }
      if (url.includes('/subordinates')) {
        return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
      }
      if (url.includes('/teams/health')) {
        return Promise.resolve({ ok: true, json: async () => dashboardResponse });
      }
      if (url.includes('/dashboard/radar')) {
        return Promise.resolve({ ok: true, json: async () => ({ dimensions: [], completedPeriods: [] }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    const user = userEvent.setup();
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('trends-tab'));
    await user.click(screen.getByRole('button', { name: 'Team Alpha' }));

    const cards = await screen.findByTestId('dimension-trend-cards');
    expect(within(cards).getByRole('heading', { name: 'Mission' })).toBeInTheDocument();
    expect(within(cards).getByRole('heading', { name: 'Delivering Value' })).toBeInTheDocument();
    expect(within(cards).getByRole('heading', { name: 'Speed' })).toBeInTheDocument();
    expect(cards.querySelectorAll('.recharts-line-curve').length).toBeGreaterThanOrEqual(3);
    expect(cards).not.toHaveTextContent('Improving');
    expect(cards).not.toHaveTextContent('Stable');
    expect(cards).not.toHaveTextContent('Declining');
    expect(cards.querySelector('.lucide-trending-up, .lucide-trending-down, .lucide-minus')).toBeNull();
  });

  it('shows the same period controls for a director and a VP', async () => {
    for (const level of ['level-2', 'level-1']) {
      cleanup();
      (getCurrentUser as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        ...mockUser,
        hierarchyLevel: level,
        hierarchyLevelId: level,
      });
      render(<ManagerPage />);
      expect(await screen.findByRole('button', { name: 'Hierarchy View' })).toBeInTheDocument();
      expect(within(screen.getByTestId('score-band-legend')).getByTestId('period-filter')).toBeInTheDocument();
      const calls = (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((call) => String(call[0]));
      expect(calls.some((url) => url.includes('/api/v1/managers/user-1/teams/health'))).toBe(true);
    }
  });
});

function healthResponse(period: string, teams: Array<Record<string, unknown>>, totalTeams = teams.length) {
  return {
    managerId: 'user-1',
    assessmentPeriod: period,
    totalTeams,
    teams,
  };
}

function team(partial: Record<string, unknown>) {
  return {
    teamId: 'team-1',
    teamName: 'Team Alpha',
    overallHealth: 0,
    hasScore: false,
    submissionCount: 0,
    dimensions: [],
    postWorkshopStatus: 'pending',
    ...partial,
  };
}

describe('Manager post-workshop radar', () => {
  it('loads only the post-workshop radar and ignores a stale period response', async () => {
    const pending = new Map<string, (value: unknown) => void>();
    (getAssessmentPeriods as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(['2026 H1', '2026 H2']);
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/subordinates')) {
        return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
      }
      if (url.includes('/teams/health')) {
        return Promise.resolve({ ok: true, json: async () => dashboardResponse });
      }
      if (url.includes('/dashboard/radar')) {
        const period = new URL(url, 'http://local').searchParams.get('assessmentPeriod') ?? '';
        expect(url).toContain('surveyScope=post_workshop');
        expect(url).not.toContain('surveyType=individual');
        return new Promise((resolve) => {
          pending.set(period, () => resolve({
            ok: true,
            json: async () => ({
              dimensions: [{ dimensionId: 'fun', avgScore: period === '2026 H2' ? 3 : 1, responseCount: period === '2026 H2' ? 8 : 2 }],
              completedPeriods: [{
                period: period || '2026 H1',
                pods: [{ teamId: 'pod-real', teamName: period === '2026 H2' ? 'Falcons' : 'Old Pod', hasScore: true }],
              }],
            }),
          }));
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });

    const user = userEvent.setup();
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('radar-tab'));
    await waitFor(() => expect(pending.has('')).toBe(true));
    pending.get('')?.();
    expect(await screen.findByText('Old Pod')).toBeInTheDocument();

    await user.selectOptions(screen.getByTestId('period-filter'), '2026 H1');
    await user.selectOptions(screen.getByTestId('period-filter'), '2026 H2');
    pending.get('2026 H2')?.();
    expect(await screen.findByText('Falcons')).toBeInTheDocument();
    expect(screen.queryByText('Old Pod')).not.toBeInTheDocument();
    pending.get('2026 H1')?.();
    await waitFor(() => expect(screen.getByText('Falcons')).toBeInTheDocument());
    expect(screen.queryByText('Old Pod')).not.toBeInTheDocument();
    expect(screen.getByText('Completed post-workshop surveys only')).toBeInTheDocument();
  });

  it('shows a neutral empty state for a successful radar response with no results', async () => {
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/dashboard/radar')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ dimensions: [], completedPeriods: [], duplicateWorkshops: [] }),
        });
      }
      if (url.includes('/teams/health')) {
        return Promise.resolve({ ok: true, json: async () => dashboardResponse });
      }
      return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
    });
    const user = userEvent.setup();
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('radar-tab'));
    expect(await screen.findByTestId('radar-empty')).toHaveTextContent(
      'No completed post-workshop results are available for the selected period yet.',
    );
    expect(screen.queryByTestId('radar-error')).not.toBeInTheDocument();
    expect(screen.queryByText('Unable to load the post-workshop radar')).not.toBeInTheDocument();
  });

  it('still treats a radar response that omits its arrays as a load failure', async () => {
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/dashboard/radar')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ dimensions: null, completedPeriods: null }) });
      }
      if (url.includes('/teams/health')) {
        return Promise.resolve({ ok: true, json: async () => dashboardResponse });
      }
      return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
    });
    const user = userEvent.setup();
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('radar-tab'));
    expect(await screen.findByTestId('radar-error')).toHaveTextContent('Unable to load the post-workshop radar');
    expect(screen.queryByTestId('radar-empty')).not.toBeInTheDocument();
  });

  it('shows a load failure instead of an empty completion list', async () => {
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/dashboard/radar')) {
        return Promise.resolve({ ok: false, status: 500, json: async () => ({}) });
      }
      if (url.includes('/teams/health')) {
        return Promise.resolve({ ok: true, json: async () => dashboardResponse });
      }
      return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
    });
    const user = userEvent.setup();
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('radar-tab'));
    expect(await screen.findByTestId('radar-error')).toHaveTextContent('Unable to load the post-workshop radar');
    expect(screen.queryByTestId('completed-pods-empty')).not.toBeInTheDocument();
  });
});

describe('Post Workshop Survey Results footer', () => {
  function installHealthMock(
    workshopByPeriod: Record<string, ReturnType<typeof healthResponse>>,
    mixed = healthResponse('', [team({ teamName: 'Mixed Team', overallHealth: 1, hasScore: true, submissionCount: 9 })]),
  ) {
    (getAssessmentPeriods as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(['2026 H1', '2025 H2']);
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/subordinates')) {
        return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
      }
      if (url.includes('/teams/health')) {
        const params = new URL(url, 'http://local').searchParams;
        if (params.get('surveyScope') === 'post_workshop') {
          const period = params.get('assessmentPeriod') ?? '';
          return Promise.resolve({ ok: true, json: async () => workshopByPeriod[period] ?? healthResponse(period, []) });
        }
        return Promise.resolve({ ok: true, json: async () => mixed });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  }

  it('uses completed post-workshop results and does not display the mixed-session score', async () => {
    installHealthMock({
      '': healthResponse('', [
        team({
          overallHealth: 3,
          hasScore: true,
          submissionCount: 1,
          postWorkshopStatus: 'submitted',
          dimensions: [{ dimensionId: 'mission', avgScore: 3, responseCount: 1 }],
        }),
      ]),
    });
    render(<ManagerPage />);

    const workshopScore = await screen.findByTestId('team-health-score');
    expect(workshopScore).toHaveTextContent('3.0');
    expect(workshopScore.className).toContain('bg-emerald-200');
    expect(workshopScore.className).toContain('text-emerald-800');
    expect(screen.getByTestId('workshop-total-submissions')).toHaveTextContent('1');
    expect(screen.getByTestId('workshop-average-health')).toHaveTextContent('3.0');
    expect(screen.queryByText('Mixed Team')).not.toBeInTheDocument();

    const workshopCall = (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mock.calls
      .map((call) => String(call[0]))
      .find((url) => url.includes('surveyScope=post_workshop'));
    expect(workshopCall).toContain('/api/v1/managers/user-1/teams/health');
    expect(workshopCall).toContain('assessmentPeriod=');
  });

  it('counts a scoreless completed survey once and leaves it out of Average Health', async () => {
    installHealthMock({
      '': healthResponse('', [
        team({ teamId: 'scored', teamName: 'Scored', overallHealth: 2, hasScore: true, submissionCount: 1, postWorkshopStatus: 'submitted', dimensions: [{ dimensionId: 'mission', avgScore: 2, responseCount: 1 }] }),
        team({ teamId: 'empty', teamName: 'No Scores', overallHealth: 0, hasScore: false, submissionCount: 1, postWorkshopStatus: 'submitted', dimensions: [] }),
        team({ teamId: 'idle', teamName: 'Unevaluated', submissionCount: 0, dimensions: [] }),
      ], 3),
    });
    render(<ManagerPage />);

    expect(await screen.findByTestId('workshop-total-teams')).toHaveTextContent('3');
    expect(screen.getByTestId('workshop-total-submissions')).toHaveTextContent('2');
    expect(screen.getByTestId('workshop-average-health')).toHaveTextContent('2.0');
    const emptyCard = screen.getByText('No Scores').closest('[data-testid="team-health-card"]') as HTMLElement;
    expect(within(emptyCard).getByText('No dimension data available')).toBeInTheDocument();
    expect(within(emptyCard).getByTestId('team-health-score')).toHaveTextContent('N/A');
    expect(within(emptyCard).getByTestId('submission-count')).toHaveTextContent('1');
  });

  it('weights All periods by team score, not by how many periods each team completed', async () => {
    installHealthMock({
      '': healthResponse('', [
        team({ teamId: 'many', teamName: 'Many Periods', overallHealth: 2, hasScore: true, submissionCount: 5, postWorkshopStatus: 'submitted' }),
        team({ teamId: 'one', teamName: 'One Period', overallHealth: 3, hasScore: true, submissionCount: 1, postWorkshopStatus: 'submitted' }),
      ], 2),
      '2026 H1': healthResponse('2026 H1', [
        team({ teamId: 'many', teamName: 'Many Periods', overallHealth: 1, hasScore: true, submissionCount: 1, postWorkshopStatus: 'submitted' }),
        team({ teamId: 'one', teamName: 'One Period', submissionCount: 0 }),
      ], 2),
    });
    const user = userEvent.setup();
    render(<ManagerPage />);

    expect(await screen.findByTestId('workshop-average-health')).toHaveTextContent('2.5');
    expect(screen.getByTestId('workshop-total-submissions')).toHaveTextContent('6');
    expect(screen.getByTestId('workshop-period-label')).toHaveTextContent('All periods');

    await user.selectOptions(screen.getByTestId('period-filter'), '2026 H1');
    await waitFor(() => expect(screen.getByTestId('workshop-average-health')).toHaveTextContent('1.0'));
    expect(screen.getByTestId('workshop-total-submissions')).toHaveTextContent('1');
    expect(screen.getByTestId('workshop-total-teams')).toHaveTextContent('2');
    expect(screen.getByTestId('workshop-period-label')).toHaveTextContent('H1 2026');

    await user.selectOptions(screen.getByTestId('period-filter'), '');
    await waitFor(() => expect(screen.getByTestId('workshop-average-health')).toHaveTextContent('2.5'));
  });

  it('ignores a slower response from the previously selected period', async () => {
    const pending = new Map<string, (value: unknown) => void>();
    (getAssessmentPeriods as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(['2026 H1', '2025 H2']);
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/subordinates')) {
        return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
      }
      if (url.includes('/teams/health') && url.includes('surveyScope=post_workshop')) {
        const period = new URL(url, 'http://local').searchParams.get('assessmentPeriod') ?? '';
        return new Promise((resolve) => {
          pending.set(period, () => resolve({
            ok: true,
            json: async () => healthResponse(period, [
              team({
                overallHealth: period === '2026 H1' ? 3 : 1,
                hasScore: true,
                submissionCount: period === '2026 H1' ? 4 : 9,
                postWorkshopStatus: 'submitted',
              }),
            ]),
          }));
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => healthResponse('', [team({ hasScore: true, overallHealth: 2, submissionCount: 1 })]),
      });
    });

    const user = userEvent.setup();
    render(<ManagerPage />);
    await waitFor(() => expect(pending.has('')).toBe(true));
    pending.get('')?.();
    expect(await screen.findByTestId('workshop-total-submissions')).toHaveTextContent('9');

    await user.selectOptions(screen.getByTestId('period-filter'), '2025 H2');
    await user.selectOptions(screen.getByTestId('period-filter'), '2026 H1');
    pending.get('2026 H1')?.();
    await waitFor(() => expect(screen.getByTestId('workshop-total-submissions')).toHaveTextContent('4'));
    expect(screen.getByTestId('workshop-average-health')).toHaveTextContent('3.0');

    pending.get('2025 H2')?.();
    await waitFor(() => expect(screen.getByTestId('workshop-total-submissions')).toHaveTextContent('4'));
    expect(screen.getByTestId('workshop-average-health')).toHaveTextContent('3.0');
  });

  it('keeps Comparison on the mixed health response', async () => {
    installHealthMock({
      '': healthResponse('', [team({ teamName: 'Workshop Team', overallHealth: 3, hasScore: true, submissionCount: 1 })]),
    });
    const user = userEvent.setup();
    render(<ManagerPage />);
    expect(await screen.findByText('Workshop Team')).toBeInTheDocument();

    await user.click(screen.getByTestId('comparison-tab'));
    await user.click(await screen.findByRole('combobox', { name: 'Search teams' }));
    const mixed = await screen.findByRole('option', { name: /Mixed Team/ });
    expect(mixed).toHaveTextContent('Health score: 1.0');
    expect(mixed.innerHTML).toContain('bg-red-100');
    expect(screen.queryByRole('option', { name: /Workshop Team/ })).not.toBeInTheDocument();
    await user.click(mixed);
    expect(await screen.findByTestId('comparison-table')).toHaveTextContent('Mixed Team');
    expect(screen.getByTestId('comparison-table')).toHaveTextContent('1.0');
    expect(screen.getByTestId('comparison-table').innerHTML).toContain('bg-red-100');
  });
});

describe('Summary View active teams', () => {
  const summaryPeriod = currentHalfYear();
  const otherPeriod = summaryPeriod === '2026 H1' ? '2025 H2' : '2026 H1';

  function pod(
    teamId: string,
    teamName: string,
    overallHealth: number,
    submissionCount: number,
    healthCheckEnabled: boolean | undefined,
    hasScore: boolean,
  ) {
    const row: Record<string, unknown> = {
      teamId,
      teamName,
      overallHealth,
      hasScore,
      submissionCount,
      dimensions: hasScore ? [{ dimensionId: 'mission', avgScore: overallHealth, responseCount: Math.max(submissionCount, 1) }] : [],
      postWorkshopStatus: submissionCount > 0 ? 'submitted' : 'pending',
    };
    if (typeof healthCheckEnabled === 'boolean') row.healthCheckEnabled = healthCheckEnabled;
    return row;
  }

  function periods(teamsFor: (period: string) => Array<Record<string, unknown>>) {
    (getAssessmentPeriods as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(['2026 H1', '2025 H2', summaryPeriod]);
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/subordinates')) {
        return Promise.resolve({ ok: true, json: async () => ({ subordinates: [] }) });
      }
      if (url.includes('/teams/health')) {
        const params = new URL(url, 'http://local').searchParams;
        if (params.get('surveyScope') === 'post_workshop') {
          const period = params.get('assessmentPeriod') ?? '';
          const teams = teamsFor(period);
          return Promise.resolve({
            ok: true,
            json: async () => ({ managerId: 'user-1', assessmentPeriod: period, totalTeams: teams.length, teams }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => healthResponse('', [team({ teamName: 'Mixed Team', overallHealth: 1, hasScore: true, submissionCount: 9, healthCheckEnabled: true })]),
        });
      }
      if (url.includes('/dashboard/radar')) {
        return Promise.resolve({ ok: true, json: async () => ({ dimensions: [], completedPeriods: [] }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  }

  function standardTeams(period: string) {
    if (period === summaryPeriod) {
      return [
        pod('cedar', 'Cedar', 3, 1, true, true),
        pod('maple', 'Maple', 0, 0, true, false),
        pod('birch', 'Birch', 1, 1, false, true),
      ];
    }
    if (period === otherPeriod) {
      return [
        pod('cedar', 'Cedar', 1, 1, true, true),
        pod('maple', 'Maple', 0, 0, true, false),
        pod('birch', 'Birch', 2, 1, false, true),
      ];
    }
    return [
      pod('cedar', 'Cedar', 2, 2, true, true),
      pod('maple', 'Maple', 0, 1, true, false),
      pod('birch', 'Birch', 3, 1, false, true),
    ];
  }

  function activityRow(name: string) {
    const matches = screen.getAllByTestId('activity-row').filter((element) => element.textContent?.includes(name));
    if (matches.length !== 1) throw new Error(`expected one activity row for ${name}, found ${matches.length}`);
    return within(matches[0]);
  }

  function expectNoActivityHeadings() {
    const panel = within(screen.getByTestId('recent-activity'));
    expect(panel.queryByRole('heading', { name: 'Recent Activity' })).not.toBeInTheDocument();
    expect(panel.queryByText('All teams')).not.toBeInTheDocument();
    expect(panel.queryByText('Opted-in teams')).not.toBeInTheDocument();
    expect(panel.queryByTestId('activity-scope')).not.toBeInTheDocument();
  }

  it('starts on Total Teams and shows the same rows as clicking that card', async () => {
    const user = userEvent.setup();
    periods(standardTeams);
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('summary-tab'));

    expect(await screen.findByTestId('total-teams-count')).toHaveTextContent('3');
    expect(screen.getByTestId('active-teams-count')).toHaveTextContent('2');
    expect(screen.getByTestId('overall-health-score')).toHaveTextContent('2.0');
    expect(screen.getByTestId('total-submissions')).toHaveTextContent('2');
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('active-teams')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Active teams')).not.toBeInTheDocument();
    expect(screen.getByText('Click to view scores for opted-in teams')).toBeInTheDocument();
    expectNoActivityHeadings();
    expect(
      within(screen.getByTestId('recent-activity')).queryByText(/post-workshop submission/)
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('total-submissions')).getByText('Completed post-workshop submissions')
    ).toBeInTheDocument();
    expect(activityRow('Birch').getByTestId('activity-opt-in')).toHaveTextContent('Opted out');
    expect(activityRow('Birch').getByTestId('activity-score')).toHaveTextContent('1.0');
    expect(activityRow('Cedar').getByTestId('activity-opt-in')).toHaveTextContent('Opted in');
    expect(activityRow('Cedar').getByTestId('activity-score')).toHaveTextContent('3.0');
    expect(activityRow('Maple').getByTestId('activity-score')).toHaveTextContent('N/A');
    expect(activityRow('Maple').getByText('No data')).toBeInTheDocument();

    await user.click(screen.getByTestId('total-teams'));
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    expect(activityRow('Maple').getByText('No data')).toBeInTheDocument();
    expect(screen.getByTestId('summary-tab').className).toContain('border-indigo-500');
  });

  it('updates Recent Activity in place from either card and the keyboard', async () => {
    const user = userEvent.setup();
    periods(standardTeams);
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('summary-tab'));
    await user.click(await screen.findByTestId('active-teams'));

    expect(screen.getByText('Overall Health Metrics')).toBeInTheDocument();
    expect(screen.getByTestId('summary-tab').className).toContain('border-indigo-500');
    expect(screen.queryByTestId('team-health-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('active-teams')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('summary-period-filter')).toHaveValue(summaryPeriod);
    expectNoActivityHeadings();
    expect(activityRow('Cedar').getByTestId('activity-score')).toHaveTextContent('3.0');
    const mapleChip = activityRow('Maple').getByTestId('activity-opt-in');
    expect(mapleChip).toHaveTextContent('Opted in');
    expect(mapleChip.className).toContain('bg-green-100');
    expect(mapleChip.tagName).toBe('SPAN');
    expect(activityRow('Maple').getByText('Maple').parentElement?.textContent).not.toContain('Opted in');
    expect(activityRow('Maple').getByTestId('activity-score')).toHaveTextContent('N/A');
    expect(activityRow('Maple').getByText('No data')).toBeInTheDocument();
    expect(screen.queryByText('Birch')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('active-teams'));
    expect(screen.getByTestId('active-teams')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Birch')).not.toBeInTheDocument();
    expect(activityRow('Maple').getByText('No data')).toBeInTheDocument();

    await user.click(screen.getByTestId('total-teams'));
    expect(screen.getByTestId('summary-tab').className).toContain('border-indigo-500');
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('active-teams')).toHaveAttribute('aria-pressed', 'false');
    expectNoActivityHeadings();
    const birchChip = activityRow('Birch').getByTestId('activity-opt-in');
    expect(birchChip).toHaveTextContent('Opted out');
    expect(birchChip.className).toContain('bg-red-100');
    expect(birchChip.compareDocumentPosition(activityRow('Birch').getByTestId('activity-score')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(activityRow('Birch').getByTestId('activity-score')).toHaveTextContent('1.0');
    expect(activityRow('Maple').getByText('No data')).toBeInTheDocument();
    expect(screen.getByTestId('overall-health-score')).toHaveTextContent('2.0');
    expect(screen.getByTestId('total-submissions')).toHaveTextContent('2');

    await user.click(screen.getByTestId('total-teams'));
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    expect(activityRow('Maple').getByText('No data')).toBeInTheDocument();
    expect(activityRow('Birch').getByTestId('activity-score')).toHaveTextContent('1.0');

    await user.click(screen.getByTestId('summary-tab'));
    const active = screen.getByTestId('active-teams');
    active.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('active-teams')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Birch')).not.toBeInTheDocument();
    expectNoActivityHeadings();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('active-teams')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Birch')).not.toBeInTheDocument();
    expect(activityRow('Cedar').getByTestId('activity-score')).toHaveTextContent('3.0');

    const total = screen.getByTestId('total-teams');
    total.focus();
    await user.keyboard(' ');
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    expectNoActivityHeadings();
    expect(activityRow('Birch').getByTestId('activity-score')).toHaveTextContent('1.0');
    expect(activityRow('Maple')).toBeTruthy();
  });

  it('keeps the selected scope when the summary period changes and ignores a stale response', async () => {
    const user = userEvent.setup();
    const queued: { period: string; finish: () => void }[] = [];
    (getAssessmentPeriods as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(['2026 H1', '2025 H2', summaryPeriod]);
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (!url.includes('/teams/health') || !url.includes('surveyScope=post_workshop')) {
        return Promise.resolve({ ok: true, json: async () => ({ subordinates: [], dimensions: [], completedPeriods: [], teams: [], totalTeams: 0 }) });
      }
      const period = new URL(url, 'http://local').searchParams.get('assessmentPeriod') ?? '';
      return new Promise((resolve) => {
        queued.push({
          period,
          finish: () => resolve({
            ok: true,
            json: async () => ({
              managerId: 'user-1',
              assessmentPeriod: period,
              totalTeams: 3,
              teams: standardTeams(period),
            }),
          }),
        });
      });
    });
    render(<ManagerPage />);
    await waitFor(() => expect(queued.some((item) => item.period === summaryPeriod)).toBe(true));
    queued.filter((item) => item.period === summaryPeriod || item.period === '').forEach((item) => item.finish());
    await user.click(await screen.findByTestId('summary-tab'));
    await user.click(await screen.findByTestId('total-teams'));
    expect(activityRow('Cedar').getByTestId('activity-score')).toHaveTextContent('3.0');

    const before = queued.length;
    await user.selectOptions(screen.getByTestId('summary-period-filter'), otherPeriod);
    await waitFor(() => expect(queued.length).toBeGreaterThan(before));
    const stale = queued[queued.length - 1];
    await user.selectOptions(screen.getByTestId('summary-period-filter'), summaryPeriod);
    const latest = queued[queued.length - 1];
    latest.finish();
    await waitFor(() => expect(activityRow('Cedar').getByTestId('activity-score')).toHaveTextContent('3.0'));
    expect(activityRow('Cedar').getByTestId('activity-score').className).toContain('bg-emerald-200');
    expect(activityRow('Birch').getByTestId('activity-score')).toHaveTextContent('1.0');
    expect(activityRow('Birch').getByTestId('activity-score').className).toContain('bg-red-100');
    expect(screen.getByTestId('summary-period-filter')).toHaveValue(summaryPeriod);
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    stale.finish();
    await waitFor(() => expect(activityRow('Cedar').getByTestId('activity-score')).toHaveTextContent('3.0'));
    expect(activityRow('Birch').getByTestId('activity-score')).toHaveTextContent('1.0');
    expect(screen.getByTestId('summary-period-filter')).toHaveValue(summaryPeriod);
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    expectNoActivityHeadings();

    await user.selectOptions(screen.getByTestId('summary-period-filter'), otherPeriod);
    queued[queued.length - 1].finish();
    await waitFor(() => expect(activityRow('Cedar').getByTestId('activity-score')).toHaveTextContent('1.0'));
    expect(activityRow('Cedar').getByTestId('activity-score').className).toContain('bg-red-100');
    expect(activityRow('Birch').getByTestId('activity-score')).toHaveTextContent('2.0');
    expect(activityRow('Birch').getByTestId('activity-score').className).toContain('bg-yellow-100');
    expect(screen.getByTestId('summary-period-filter')).toHaveValue(otherPeriod);
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    expectNoActivityHeadings();
  });

  it('lists every matching team once, including teams past the old submitter-only list', async () => {
    const user = userEvent.setup();
    periods((period) => {
      const extras = Array.from({ length: 6 }, (_, index) => pod(`extra-${index}`, `Extra ${index}`, 0, 0, true, false));
      return [...standardTeams(period), ...extras];
    });
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('summary-tab'));
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByTestId('activity-row')).toHaveLength(9);
    await user.click(screen.getByTestId('total-teams'));
    const names = screen.getAllByTestId('activity-row').map((row) => row.textContent ?? '');
    expect(names.filter((name) => name.includes('Extra 5'))).toHaveLength(1);
    expect(screen.getAllByTestId('activity-row')).toHaveLength(9);
    expect(new Set(screen.getAllByTestId('activity-row').map((row) => row.textContent)).size).toBe(9);
  });

  it('shows an empty opted-in state and restores every team from Total Teams', async () => {
    const user = userEvent.setup();
    periods(() => [
      pod('birch', 'Birch', 1.5, 1, false, true),
      pod('alder', 'Alder', 0, 0, false, false),
    ]);
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('summary-tab'));
    expect(await screen.findByTestId('total-teams-count')).toHaveTextContent('2');
    expect(screen.getByTestId('active-teams-count')).toHaveTextContent('0');
    await user.click(screen.getByTestId('active-teams'));
    expect(screen.getByTestId('summary-tab').className).toContain('border-indigo-500');
    expect(screen.getByTestId('opted-in-empty')).toHaveTextContent('No teams are opted in');
    expect(screen.queryByTestId('activity-row')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('total-teams'));
    expect(screen.getByTestId('total-teams')).toHaveAttribute('aria-pressed', 'true');
    expectNoActivityHeadings();
    expect(activityRow('Birch').getByTestId('activity-opt-in')).toHaveTextContent('Opted out');
    expect(activityRow('Alder').getByTestId('activity-score')).toHaveTextContent('N/A');
    expect(activityRow('Alder').getByText('No data')).toBeInTheDocument();
  });

  it('does not treat a missing opt-in flag as opted out', async () => {
    const user = userEvent.setup();
    periods(() => [
      pod('cedar', 'Cedar', 2, 1, undefined, true),
      pod('birch', 'Birch', 1, 1, undefined, true),
    ]);
    render(<ManagerPage />);
    await user.click(await screen.findByTestId('summary-tab'));
    expect(await screen.findByTestId('active-teams-count')).toHaveTextContent('N/A');
    expect(screen.getByTestId('total-teams-count')).toHaveTextContent('2');
    await user.click(screen.getByTestId('active-teams'));
    expect(screen.getByTestId('opt-in-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('opted-in-empty')).not.toBeInTheDocument();
    expect(screen.queryByTestId('activity-row')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('total-teams'));
    const unknownChip = activityRow('Cedar').getByTestId('activity-opt-in');
    expect(unknownChip).toHaveTextContent('Opt-in unknown');
    expect(unknownChip.className).toContain('bg-gray-100');
    expect(unknownChip.className).not.toContain('bg-red-100');
    expect(activityRow('Birch').getByTestId('activity-opt-in')).toHaveTextContent('Opt-in unknown');
    expect(activityRow('Cedar').getByTestId('activity-score')).toHaveTextContent('2.0');
  });

  it('does not change standalone results, radar, or comparison', async () => {
    const user = userEvent.setup();
    periods(standardTeams);
    render(<ManagerPage />);
    const cards = await screen.findAllByTestId('team-health-card');
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => within(card).getByTestId('team-name').textContent)).toEqual(['Cedar', 'Birch', 'Maple']);
    await user.click(screen.getByTestId('summary-tab'));
    await user.click(await screen.findByTestId('active-teams'));
    expectNoActivityHeadings();
    await user.click(screen.getByRole('button', { name: 'Post Workshop Survey Results' }));
    expect(screen.getByTestId('period-filter')).toHaveValue('');
    const restored = screen.getAllByTestId('team-health-card');
    expect(restored).toHaveLength(3);
    expect(restored.map((card) => within(card).getByTestId('team-name').textContent)).toEqual(['Cedar', 'Birch', 'Maple']);
    expect(within(restored[1]).getByTestId('team-health-score')).toHaveTextContent('3.0');
    await user.click(screen.getByTestId('radar-tab'));
    expect(screen.getByTestId('period-filter')).toHaveValue('');
    await user.click(screen.getByTestId('comparison-tab'));
    await user.click(await screen.findByRole('combobox', { name: 'Search teams' }));
    const mixed = await screen.findByRole('option', { name: /Mixed Team/ });
    expect(mixed).toHaveTextContent('1.0');
    expect(screen.queryByRole('option', { name: /Cedar/ })).not.toBeInTheDocument();
  });
});

describe('Hierarchy View team labels', () => {
  const hierarchyTeams = [
    { teamId: 'alpha', teamName: 'Alpha', overallHealth: 0, hasScore: false, submissionCount: 0, healthCheckEnabled: false, dimensions: [] },
    { teamId: 'beta', teamName: 'Beta', overallHealth: 3, hasScore: true, submissionCount: 1, healthCheckEnabled: true, dimensions: [] },
  ];
  const hierarchySubs = [
    { id: 'lead-1', username: 'lead1', name: 'Lead One', hierarchyLevelId: 'level-4', reportsTo: 'user-1', teamIds: ['alpha', 'alpha', 'missing-team'] },
    { id: 'blank', username: 'blank', name: 'No Membership', hierarchyLevelId: 'level-5', reportsTo: 'lead-1', teamIds: [] },
  ];

  beforeEach(() => {
    (getCurrentUser as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      ...mockUser,
      teamIds: ['alpha'],
    });
    (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url.includes('/subordinates')) {
        return Promise.resolve({ ok: true, json: async () => ({ subordinates: hierarchySubs }) });
      }
      if (url.includes('/teams/health')) {
        return Promise.resolve({ ok: true, json: async () => ({ managerId: 'user-1', teams: hierarchyTeams, totalTeams: hierarchyTeams.length }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ dimensions: [], completedPeriods: [] }) });
    });
  });

  it.each(['level-3', 'level-2', 'level-1'])('labels supervised teams separately from membership for %s', async (level) => {
    const user = userEvent.setup();
    (getCurrentUser as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      ...mockUser,
      hierarchyLevel: level,
      hierarchyLevelId: level,
      teamIds: ['alpha'],
    });
    render(<ManagerPage />);
    await user.click(await screen.findByRole('button', { name: 'Hierarchy View' }));

    const root = await screen.findByTestId('org-node-user-1');
    const rootOwn = root.firstElementChild as HTMLElement;
    expect(within(rootOwn).getByTestId('supervised-teams')).toHaveTextContent('Supervised teams: Alpha, Beta');
    expect(within(rootOwn).getByTestId('member-teams')).toHaveTextContent('Alpha');
    expect(within(rootOwn).getByTestId('member-teams')).not.toHaveTextContent('Member of');
    expect(within(rootOwn).getByTestId('member-teams')).not.toHaveTextContent('Beta');

    const lead = within(root).getByTestId('org-node-lead-1');
    expect(within(lead).queryByTestId('supervised-teams')).not.toBeInTheDocument();
    expect(within(lead).getByTestId('member-teams')).toHaveTextContent('Alpha');
    expect(within(lead).getByTestId('member-teams')).not.toHaveTextContent('Member of');
    expect(within(lead).getByTestId('member-teams')).not.toHaveTextContent('Beta');
    expect(within(lead).getByTestId('member-teams')).not.toHaveTextContent('missing-team');
    const blank = within(lead).getByTestId('org-node-blank');
    expect(blank).toHaveTextContent('No Membership');
    expect(within(blank).queryByTestId('member-teams')).not.toBeInTheDocument();
    expect(within(blank).queryByTestId('supervised-teams')).not.toBeInTheDocument();
  });
});

describe('manager Excel export control', () => {
  it.each(['level-3', 'level-2', 'level-1'])('exports the summary workbook from results and actions before Summary for %s', async (level) => {
    const user = userEvent.setup();
    const summaryPeriod = currentHalfYear();
    (getCurrentUser as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      ...mockUser,
      hierarchyLevel: level,
      hierarchyLevelId: level,
    });
    (getAssessmentPeriods as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(['2025 H2', summaryPeriod]);
    (listActionItems as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    downloadStyledWorkbook.mockClear();

    render(<ManagerPage />);
    expect(await screen.findByTestId('export-excel-btn')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post Workshop Survey Results' }).className).toContain('border-indigo-500');

    await user.click(screen.getByTestId('manager-actions-tab'));
    expect(screen.getByTestId('export-excel-btn')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Post Workshop Survey Results' }));
    await screen.findByRole('option', { name: 'H2 2025' });
    await user.selectOptions(screen.getByTestId('period-filter'), '2025 H2');
    const callsBeforeExport = (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    await user.click(screen.getByTestId('export-excel-btn'));

    await waitFor(() => expect(downloadStyledWorkbook).toHaveBeenCalled());
    const exportUrls = (authenticatedFetch as unknown as ReturnType<typeof vi.fn>).mock.calls
      .slice(callsBeforeExport)
      .map((call) => String(call[0]));
    expect(exportUrls.some((url) => url.includes('surveyScope=post_workshop') && url.includes(`assessmentPeriod=${encodeURIComponent(summaryPeriod)}`))).toBe(true);
    expect(exportUrls.some((url) => url.includes('assessmentPeriod=2025%20H2'))).toBe(false);
    expect(listActionItems).toHaveBeenCalledWith('team-1');
    const [workbook, filename] = downloadStyledWorkbook.mock.calls[0] as [XLSX.WorkBook, string];
    expect(filename).toBe(`health-check-manager-${formatPeriodLabel(summaryPeriod).replace(/\s+/g, '-').toLowerCase()}.xlsx`);
    expect(workbook.SheetNames).toEqual(['Team Summary', 'Dimension Breakdown', 'Action Items']);
    const summary = XLSX.utils.sheet_to_json(workbook.Sheets['Team Summary'], { header: 1, raw: true, defval: '' }) as (string | number)[][];
    expect(summary.filter((row) => row[0] === 'Stored period')).toEqual([
      ['Stored period', summaryPeriod, '', ''],
    ]);
    expect(summary.some((row) => row[0] === 'Team Alpha' && row[1] === 2.5)).toBe(true);
    const actions = XLSX.utils.sheet_to_json(workbook.Sheets['Action Items'], { header: 1, raw: true, defval: '' }) as (string | number)[][];
    expect(actions.some((row) => row[0] === 'No action items')).toBe(true);
  });
});
