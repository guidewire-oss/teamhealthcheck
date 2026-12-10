import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ManagerPage from '../page';
import { getCurrentUser, authenticatedFetch } from '@/lib/auth';
import { getAssessmentPeriods } from '@/lib/api/health-checks';
import { listManagerTeamsActionSummary } from '@/lib/api/action-items';

const { router } = vi.hoisted(() => ({ router: { push: vi.fn() } }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
}));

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

  it('shows team health data under Post Workshop Survey Results by default', async () => {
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

    expect(await screen.findByTestId('team-health-score')).toHaveTextContent('3.0');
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
    expect(await screen.findByRole('option', { name: /Mixed Team - Health: 1\.0/ })).toBeInTheDocument();
  });
});
