/**
 * Tests for the Team Lead assessment-period selection modal, shown before the
 * "Take Survey" and "Post-Workshop Survey" buttons open the actual survey.
 *
 * Covers:
 *  - Clicking either button opens the period-selection modal instead of navigating immediately.
 *  - Automatic period selection is the modal's dropdown default.
 *  - The Team Lead can select a previous period.
 *  - Confirming "Take Survey" passes the selected period into the survey via the query param.
 *  - Confirming "Take Post-Workshop Survey" passes the selected period (and survey type).
 *  - Default (unchanged) behavior when the dropdown is left at auto-detection.
 *  - Cancel/close dismisses the modal without navigating.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DashboardPage from '../page';
import { authenticatedFetch, getCurrentUser } from '@/lib/auth';
import { getAssessmentPeriods } from '@/lib/api/health-checks';

const push = vi.fn();
const router = { push };

vi.mock('next/navigation', () => ({
  useRouter: () => router,
}));

vi.mock('@/lib/auth', () => ({
  getCurrentUser: vi.fn(() => ({
    id: 'lead-1',
    name: 'Taylor Lead',
    hierarchyLevelId: 'level-4',
    teamIds: ['team-1'],
  })),
  logout: vi.fn(),
  authenticatedFetch: vi.fn().mockResolvedValue({ ok: false, status: 404 }),
}));

vi.mock('@/lib/org-config', () => ({
  getOrgConfig: () => ({ companyName: 'Acme' }),
  getHierarchyLevel: () => ({ id: 'level-4', name: 'Team Lead' }),
  getUserPermissions: () => ({ canExportData: true }),
}));

const getTeamInfoCached = vi.fn();
vi.mock('@/lib/api/teams', () => ({
  getTeamInfoCached: (...args: unknown[]) => getTeamInfoCached(...args),
}));

const checkSurveyEligibility = vi.fn();
vi.mock('@/lib/api/health-checks', () => ({
  getTeamSubmissionStatus: vi.fn().mockResolvedValue({
    teamId: 'team-1',
    assessmentPeriod: '2026 H2',
    totalMembers: 1,
    submittedMembers: 0,
    allSubmitted: false,
    postWorkshopExists: false,
  }),
  getAssessmentPeriods: vi.fn().mockResolvedValue([]),
  checkSurveyEligibility: (...args: unknown[]) => checkSurveyEligibility(...args),
}));

vi.mock('@/components/OnboardingModal', () => ({ default: () => null }));
vi.mock('@/components/ActionItemsTab', () => ({ default: () => null }));

const TEAM_INFO = {
  id: 'team-1',
  name: 'Falcons',
  cadence: 'half-yearly',
  members: [],
};

describe('Team Lead dashboard: assessment period selection modal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.setSystemTime(new Date(2026, 8, 22)); // Sep 22, 2026 -> auto period "2026 H2"
    vi.mocked(getCurrentUser).mockReturnValue({
      id: 'lead-1',
      name: 'Taylor Lead',
      hierarchyLevelId: 'level-4',
      teamIds: ['team-1'],
    });
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: false, status: 404 });
    vi.mocked(getAssessmentPeriods).mockResolvedValue([]);
    getTeamInfoCached.mockResolvedValue(TEAM_INFO);
    checkSurveyEligibility.mockResolvedValue({ eligible: true });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  });

  it('does not show the period-selection modal on initial load', async () => {
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
    expect(screen.queryByTestId('period-selection-modal')).not.toBeInTheDocument();
  });

  it('opens the period-selection modal (not the survey) when "Take Survey" is clicked', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('take-survey-button'));

    expect(screen.getByTestId('period-selection-modal')).toBeInTheDocument();
    expect(screen.getByText('Select assessment period')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('opens the period-selection modal (not the survey) when "Post-Workshop Survey" is clicked', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('post-workshop-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('post-workshop-survey-button'));

    expect(screen.getByTestId('period-selection-modal')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('auto-selects the current-date period as the modal dropdown default', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('take-survey-button'));

    await waitFor(() => expect(screen.getByTestId('take-survey-period-select')).toHaveValue('2026 H2'));
  });

  it('lets the Team Lead select a previous period (e.g. H1 2026)', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('take-survey-button'));

    await waitFor(() => expect(screen.getByTestId('take-survey-period-select')).toHaveValue('2026 H2'));
    await user.selectOptions(screen.getByTestId('take-survey-period-select'), '2026 H1');

    expect(screen.getByTestId('take-survey-period-select')).toHaveValue('2026 H1');
  });

  it('shows a "Take Survey" confirm button in the modal for the regular survey flow', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('take-survey-button'));

    expect(screen.getByTestId('period-selection-confirm-button')).toHaveTextContent('Take Survey');
  });

  it('shows a "Take Post-Workshop Survey" confirm button in the modal for the post-workshop flow', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('post-workshop-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('post-workshop-survey-button'));

    expect(screen.getByTestId('period-selection-confirm-button')).toHaveTextContent('Take Post-Workshop Survey');
  });

  it('passes the selected period into the survey when confirming "Take Survey"', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('take-survey-button'));

    await waitFor(() => expect(screen.getByTestId('take-survey-period-select')).toHaveValue('2026 H2'));
    await user.selectOptions(screen.getByTestId('take-survey-period-select'), '2026 H1');
    await user.click(screen.getByTestId('period-selection-confirm-button'));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/survey?team=team-1&period=2026+H1'));
    expect(checkSurveyEligibility).toHaveBeenCalledWith({
      surveyType: 'individual',
      assessmentPeriod: '2026 H1',
      teamId: 'team-1',
      userId: 'lead-1',
    });
  });

  it('passes the selected period and survey type into the survey when confirming "Take Post-Workshop Survey"', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('post-workshop-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('post-workshop-survey-button'));

    await waitFor(() => expect(screen.getByTestId('take-survey-period-select')).toHaveValue('2026 H2'));
    await user.selectOptions(screen.getByTestId('take-survey-period-select'), '2026 H1');
    await user.click(screen.getByTestId('period-selection-confirm-button'));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/survey?team=team-1&type=post_workshop&period=2026+H1'));
    expect(checkSurveyEligibility).toHaveBeenCalledWith({
      surveyType: 'post_workshop',
      assessmentPeriod: '2026 H1',
      teamId: 'team-1',
      userId: undefined,
    });
  });

  it('passes the auto-detected period into both surveys when the dropdown is left unchanged (default behavior)', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());

    await user.click(screen.getByTestId('take-survey-button'));
    await waitFor(() => expect(screen.getByTestId('take-survey-period-select')).toHaveValue('2026 H2'));
    await user.click(screen.getByTestId('period-selection-confirm-button'));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/survey?team=team-1&period=2026+H2'));

    await user.click(screen.getByTestId('post-workshop-survey-button'));
    await waitFor(() => expect(screen.getByTestId('take-survey-period-select')).toHaveValue('2026 H2'));
    await user.click(screen.getByTestId('period-selection-confirm-button'));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/survey?team=team-1&type=post_workshop&period=2026+H2'));
  });

  it('closes the modal without navigating when Cancel is clicked', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('take-survey-button'));
    expect(screen.getByTestId('period-selection-modal')).toBeInTheDocument();

    await user.click(screen.getByTestId('period-selection-cancel-button'));

    expect(screen.queryByTestId('period-selection-modal')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('closes the modal without navigating when the close (X) button is clicked', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('post-workshop-survey-button')).toBeInTheDocument());
    await user.click(screen.getByTestId('post-workshop-survey-button'));
    expect(screen.getByTestId('period-selection-modal')).toBeInTheDocument();

    await user.click(screen.getByTestId('period-selection-close-button'));

    expect(screen.queryByTestId('period-selection-modal')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('does not render the take-survey period dropdown on the main page until a button is clicked', async () => {
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());

    // The take-survey period dropdown only exists inside the period-selection modal.
    expect(screen.queryByTestId('take-survey-period-select')).not.toBeInTheDocument();
  });

  describe('eligibility check before opening a survey', () => {
    it('shows the "already submitted" modal instead of opening the survey when Individual Survey is ineligible', async () => {
      checkSurveyEligibility.mockResolvedValue({
        eligible: false,
        reason: 'duplicate',
        submittedPeriod: 'H1 2026',
        nextEligiblePeriod: 'H2 2026',
      });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(screen.getByTestId('duplicate-submission-modal')).toBeInTheDocument());
      expect(screen.queryByTestId('period-selection-modal')).not.toBeInTheDocument();
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('Individual Survey');
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('H1 2026');
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('H2 2026');
      expect(push).not.toHaveBeenCalled();
    });

    it('tells the Team Lead their team is not opted in instead of opening the survey', async () => {
      checkSurveyEligibility.mockResolvedValue({ eligible: false, reason: 'participation_disabled' });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(screen.getByTestId('duplicate-submission-modal')).toBeInTheDocument());
      expect(screen.getByTestId('duplicate-submission-modal')).toHaveTextContent('Team Not Opted In');
      expect(screen.getByTestId('not-enrolled-message')).toHaveTextContent('not opted in to Team Health Check');
      expect(screen.getByTestId('duplicate-submission-message')).not.toHaveTextContent('already submitted');
      expect(push).not.toHaveBeenCalled();
    });

    it('shows the "already submitted" modal instead of opening the survey when Post-Workshop Survey is ineligible', async () => {
      checkSurveyEligibility.mockResolvedValue({
        eligible: false,
        reason: 'duplicate',
        submittedPeriod: 'H1 2026',
        nextEligiblePeriod: 'H2 2026',
      });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('post-workshop-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('post-workshop-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(screen.getByTestId('duplicate-submission-modal')).toBeInTheDocument());
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('Post-Workshop Survey');
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('H1 2026');
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('H2 2026');
      // The survey belongs to the team, so another Team Lead can land here without having
      // submitted anything themselves.
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('Your team has already submitted');
      expect(push).not.toHaveBeenCalled();
    });

    it('shows "Your next survey is scheduled for H1 <next year>" for the Individual Survey when the last submission was H2 (year rollover)', async () => {
      checkSurveyEligibility.mockResolvedValue({
        eligible: false,
        reason: 'duplicate',
        submittedPeriod: 'H2 2026',
        nextEligiblePeriod: 'H1 2027',
      });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(screen.getByTestId('duplicate-submission-modal')).toBeInTheDocument());
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('Individual Survey');
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('H2 2026');
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('H1 2027');
      expect(screen.getByTestId('duplicate-submission-message').textContent).not.toMatch(/Q[1-4]/);
    });

    it('shows "Your next survey is scheduled for H1 <next year>" for the Post-Workshop Survey when the last submission was H2 (year rollover)', async () => {
      checkSurveyEligibility.mockResolvedValue({
        eligible: false,
        reason: 'duplicate',
        submittedPeriod: 'H2 2026',
        nextEligiblePeriod: 'H1 2027',
      });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('post-workshop-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('post-workshop-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(screen.getByTestId('duplicate-submission-modal')).toBeInTheDocument());
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('Post-Workshop Survey');
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('H2 2026');
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('H1 2027');
      expect(screen.getByTestId('duplicate-submission-message').textContent).not.toMatch(/Q[1-4]/);
    });

    it('opens the survey normally when eligible', async () => {
      checkSurveyEligibility.mockResolvedValue({ eligible: true });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(push).toHaveBeenCalledWith('/survey?team=team-1&period=2026+H2'));
      expect(screen.queryByTestId('duplicate-submission-modal')).not.toBeInTheDocument();
    });

    it('closes the duplicate-submission modal via the Close button', async () => {
      checkSurveyEligibility.mockResolvedValue({
        eligible: false,
        reason: 'duplicate',
        submittedPeriod: 'H1 2026',
        nextEligiblePeriod: 'H2 2026',
      });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));
      await waitFor(() => expect(screen.getByTestId('duplicate-submission-modal')).toBeInTheDocument());

      await user.click(screen.getByTestId('duplicate-submission-close-button'));

      expect(screen.queryByTestId('duplicate-submission-modal')).not.toBeInTheDocument();
      expect(push).not.toHaveBeenCalled();
    });

    it('checks the individual survey eligibility for the logged-in user and names the team so an opted-out team is caught', async () => {
      checkSurveyEligibility.mockResolvedValue({ eligible: true });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(checkSurveyEligibility).toHaveBeenCalled());
      const call = checkSurveyEligibility.mock.calls[0][0];
      expect(call.surveyType).toBe('individual');
      expect(call.userId).toBe('lead-1');
      expect(call.teamId).toBe('team-1');
    });

    it('checks the post-workshop eligibility by the selected team', async () => {
      checkSurveyEligibility.mockResolvedValue({ eligible: true });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('post-workshop-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('post-workshop-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(checkSurveyEligibility).toHaveBeenCalled());
      const call = checkSurveyEligibility.mock.calls[0][0];
      expect(call.surveyType).toBe('post_workshop');
      expect(call.teamId).toBe('team-1');
      expect(call.userId).toBeUndefined();
    });

    it('fails open (opens the survey) if the eligibility check itself errors', async () => {
      checkSurveyEligibility.mockRejectedValue(new Error('network error'));
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(push).toHaveBeenCalledWith('/survey?team=team-1&period=2026+H2'));
      expect(screen.queryByTestId('duplicate-submission-modal')).not.toBeInTheDocument();
    });

    it.each(['future_period', 'past_period', 'invalid_period'])(
      'says the period is not available, never "already submitted", when the reason is %s',
      async (reason) => {
        checkSurveyEligibility.mockResolvedValue({ eligible: false, reason });
        const user = userEvent.setup({ delay: null });
        render(<DashboardPage />);

        await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
        await user.click(screen.getByTestId('take-survey-button'));
        await user.click(screen.getByTestId('period-selection-confirm-button'));

        await waitFor(() => expect(screen.getByTestId('duplicate-submission-modal')).toBeInTheDocument());
        const modal = screen.getByTestId('duplicate-submission-modal');
        expect(modal).toHaveTextContent('Period Not Available');
        expect(modal).toHaveTextContent('is not open for submission');
        expect(modal).not.toHaveTextContent('already submitted');
        expect(modal).not.toHaveTextContent('scheduled for');
        expect(push).not.toHaveBeenCalled();
      },
    );

    it('shows the blocked period in the same user-facing format as the rest of the page', async () => {
      checkSurveyEligibility.mockResolvedValue({ eligible: false, reason: 'past_period' });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(screen.getByTestId('duplicate-submission-modal')).toBeInTheDocument());
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('H2 2026');
      expect(screen.getByTestId('duplicate-submission-message').textContent).not.toContain('2026 H2');
    });

    it('leaves out the "next survey" sentence when there is no later period to point to', async () => {
      checkSurveyEligibility.mockResolvedValue({
        eligible: false,
        reason: 'duplicate',
        submittedPeriod: 'H1 2026',
      });
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));
      await user.click(screen.getByTestId('period-selection-confirm-button'));

      await waitFor(() => expect(screen.getByTestId('duplicate-submission-modal')).toBeInTheDocument());
      expect(screen.getByTestId('duplicate-submission-message')).toHaveTextContent('already submitted');
      expect(screen.getByTestId('duplicate-submission-message')).not.toHaveTextContent('scheduled for');
    });

    it('only offers periods that can still be started, and shows them in the user-facing format', async () => {
      const user = userEvent.setup({ delay: null });
      render(<DashboardPage />);

      await waitFor(() => expect(screen.getByTestId('take-survey-button')).toBeInTheDocument());
      await user.click(screen.getByTestId('take-survey-button'));

      const options = within(screen.getByTestId('take-survey-period-select'))
        .getAllByRole('option')
        .map((option) => option.textContent);
      // Sep 2026: this year's two half-years. Earlier years are always rejected as "past".
      expect(options).toEqual(['H2 2026 (current)', 'H1 2026']);
    });
  });
});

function dimension(dimensionId: string, score: number) {
  return { dimensionId, score, trend: 'stable', comment: '' };
}

function session(id: string, userName: string, surveyType: string, assessmentPeriod: string, score: number) {
  return {
    sessionId: id,
    userId: id,
    userName,
    date: '2026-03-15T00:00:00Z',
    surveyType,
    assessmentPeriod,
    dimensions: [dimension('mission', score)],
  };
}

describe('Team Lead dashboard tab settings', () => {
  const sessions = [
    ...[1, 1].map((score, index) => session(`h1-${index}`, `H1 Member ${index}`, 'individual', '2026 H1', score)),
    ...Array.from({ length: 8 }, (_, index) => session(`h2-${index}`, `H2 Member ${index}`, 'individual', '2026 H2', 3)),
    session('workshop', 'Workshop', 'post_workshop', '2026 H1', 1),
  ];

  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 8, 22));
    vi.mocked(getCurrentUser).mockReturnValue({
      id: 'lead-1',
      name: 'Taylor Lead',
      hierarchyLevelId: 'level-4',
      teamIds: ['team-1'],
    });
    getTeamInfoCached.mockResolvedValue(TEAM_INFO);
    vi.mocked(getAssessmentPeriods).mockResolvedValue(['2026 H1', '2025 H2']);
    vi.mocked(authenticatedFetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ responses: sessions }),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps each tab’s period and survey type, and weights radar periods equally', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('radar-dimension-averages')).toHaveTextContent('mission=2'));
    expect(screen.getByTestId('radar-dimension-averages')).not.toHaveTextContent('mission=2.6');
    expect(screen.getByTestId('score-band-legend')).toBeInTheDocument();
    expect(screen.getByTestId('survey-type-individual')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('distribution-tab'));
    expect(screen.queryByTestId('score-band-legend')).not.toBeInTheDocument();
    const distributionToggle = screen.getByTestId('survey-type-toggle');
    const distributionPeriod = await screen.findByTestId('period-filter');
    const distributionHeading = screen.getByRole('heading', { name: 'Response Distribution' });
    expect(distributionToggle.compareDocumentPosition(distributionPeriod) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(distributionPeriod.compareDocumentPosition(distributionHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(distributionHeading.compareDocumentPosition(screen.getByTestId('distribution-breakdown-btn')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(distributionPeriod).toHaveValue('2026 H2');
    expect(within(distributionPeriod).queryByRole('option', { name: 'All periods' })).not.toBeInTheDocument();
    await user.selectOptions(distributionPeriod, '2026 H1');
    await user.click(screen.getByTestId('survey-type-post-workshop'));
    expect(screen.getByText('1 resp.')).toBeInTheDocument();

    await user.click(screen.getByTestId('radar-tab'));
    expect(screen.getByTestId('survey-type-individual')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('radar-dimension-averages')).toHaveTextContent('mission=2');
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('distribution-tab'));
    expect(screen.getByTestId('period-filter')).toHaveValue('2026 H1');
    expect(screen.getByTestId('survey-type-post-workshop')).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByTestId('responses-tab'));
    const responsesTitle = screen.getByRole('heading', { name: 'Individual Team Responses' });
    const responsesPeriod = screen.getByTestId('period-filter');
    const firstPeriodHeading = screen.getAllByTestId('period-heading')[0];
    expect(responsesTitle.compareDocumentPosition(responsesPeriod) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(responsesPeriod.compareDocumentPosition(firstPeriodHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(firstPeriodHeading.compareDocumentPosition(screen.getByTestId('matrix-view-btn')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(responsesPeriod).toHaveValue('2026 H2');
    expect(within(responsesPeriod).getByRole('option', { name: 'All periods' })).toBeInTheDocument();
    expect(screen.queryByTestId('score-band-legend')).not.toBeInTheDocument();
    expect(screen.queryByTestId('survey-type-toggle')).not.toBeInTheDocument();
    expect(screen.queryByText('Workshop')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('trends-tab'));
    expect(screen.getByTestId('trends-dimensions-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('dimension-trend-mission')).toBeInTheDocument();
    expect(screen.queryByTestId('manager-period-bars')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('trends-overview-btn'));
    expect(screen.getByTestId('manager-period-bars')).toBeInTheDocument();
    expect(screen.queryByTestId('dimension-trend-cards')).not.toBeInTheDocument();
    expect(screen.queryByTestId('score-band-legend')).not.toBeInTheDocument();
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();
    expect(screen.queryByTestId('survey-type-toggle')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('actions-tab'));
    expect(screen.queryByTestId('score-band-legend')).not.toBeInTheDocument();
    expect(screen.queryByTestId('period-filter')).not.toBeInTheDocument();
    expect(screen.queryByText(/^[0-9]\.[0-9]$/)).not.toBeInTheDocument();
  });

  it('lists All periods newest first in Matrix and Cards, and leaves one period as selected', async () => {
    getTeamInfoCached.mockResolvedValue(TEAM_INFO);
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await user.click(await screen.findByTestId('responses-tab'));
    await user.selectOptions(screen.getByTestId('period-filter'), '2026 H1');
    expect(screen.getAllByTestId('period-heading').map((heading) => heading.textContent)).toEqual(['H1 2026']);
    expect(screen.getByText('H1 Member 0')).toBeInTheDocument();
    expect(screen.queryByText('H2 Member 0')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByTestId('period-filter'), 'all');
    expect(screen.getAllByTestId('period-heading').map((heading) => heading.textContent)).toEqual(['H2 2026', 'H1 2026']);
    const matrixNames = screen.getAllByText(/H[12] Member 0/);
    expect(matrixNames.map((name) => name.textContent)).toEqual(['H2 Member 0', 'H1 Member 0']);

    await user.click(screen.getByTestId('cards-view-btn'));
    expect(screen.getAllByTestId('period-heading').map((heading) => heading.textContent)).toEqual(['H2 2026', 'H1 2026']);
    const h2Card = screen.getByTestId('response-card-toggle-h2-0');
    const h1Card = screen.getByTestId('response-card-toggle-h1-0');
    expect(h2Card.compareDocumentPosition(h1Card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('starts cards expanded for one period and collapsed for all periods, without locking later toggles', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await user.click(await screen.findByTestId('responses-tab'));
    await user.click(screen.getByTestId('cards-view-btn'));
    const firstCard = await screen.findByTestId('response-card-toggle-h2-0');
    expect(firstCard).toHaveAttribute('aria-expanded', 'true');

    await user.selectOptions(screen.getByTestId('period-filter'), 'all');
    expect(screen.getByTestId('response-card-toggle-h1-0')).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByTestId('response-card-toggle-h1-0'));
    expect(screen.getByTestId('response-card-toggle-h1-0')).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByTestId('distribution-tab'));
    await user.selectOptions(screen.getByTestId('period-filter'), '2025 H2');
    await user.click(screen.getByTestId('responses-tab'));
    expect(screen.getByTestId('response-card-toggle-h1-0')).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByTestId('matrix-view-btn'));
    await user.click(screen.getByTestId('cards-view-btn'));
    expect(screen.getByTestId('response-card-toggle-h1-0')).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows the empty current half instead of an older period, including on 22 December', async () => {
    vi.setSystemTime(new Date(2026, 11, 22));
    vi.mocked(authenticatedFetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ responses: [session('old', 'Old Member', 'individual', '2025 H2', 3)] }),
    });
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await user.click(await screen.findByTestId('distribution-tab'));
    expect(screen.getByTestId('period-filter')).toHaveValue('2026 H2');
    expect(screen.getByText('No distribution data available')).toBeInTheDocument();
    expect(screen.queryByText('Old Member')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('radar-tab'));
    await waitFor(() => expect(screen.getByTestId('radar-dimension-averages')).toHaveTextContent('mission=3'));
  });

  it('ignores a late response from the previously selected pod', async () => {
    vi.mocked(getCurrentUser).mockReturnValue({
      id: 'lead-1',
      name: 'Taylor Lead',
      hierarchyLevelId: 'level-4',
      teamIds: ['team-a', 'team-b'],
    });
    getTeamInfoCached.mockImplementation(async (id: string) => ({
      id,
      name: id === 'team-b' ? 'Beta Squad' : 'Alpha Squad',
      cadence: 'half-yearly',
      members: [],
    }));
    let releaseAlpha: (value: unknown) => void = () => {};
    vi.mocked(authenticatedFetch).mockImplementation((url: RequestInfo) => {
      const target = String(url);
      if (target.includes('/dashboard/individual-responses') && target.includes('/teams/team-a/')) {
        return new Promise((resolve) => {
          releaseAlpha = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({
              responses: [
                session('alpha', 'Alpha Only', 'individual', '2026 H2', 1),
                session('alpha-pw', 'Alpha Workshop', 'post_workshop', '2024 H1', 2),
              ],
            }),
          });
        });
      }
      if (target.includes('/dashboard/individual-responses') && target.includes('/teams/team-b/')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ responses: [session('beta', 'Beta Only', 'individual', '2026 H2', 3)] }),
        });
      }
      return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
    });

    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);
    await user.selectOptions(await screen.findByTestId('team-selector'), 'team-b');
    await user.click(await screen.findByTestId('responses-tab'));
    expect(await screen.findByText('Beta Only')).toBeInTheDocument();

    releaseAlpha(undefined);
    await waitFor(() => expect(screen.getByText('Beta Only')).toBeInTheDocument());
    expect(screen.queryByText('Alpha Only')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('trends-tab'));
    expect(screen.getByText('No trend data available')).toBeInTheDocument();
    expect(screen.queryByTestId('dimension-trend-mission')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('trends-overview-btn'));
    expect(screen.getByText('No post-workshop trend data for this team')).toBeInTheDocument();
  });

  it('titles the distribution chart axis as response counts in both survey modes', async () => {
    getTeamInfoCached.mockResolvedValue(TEAM_INFO);
    const counted = (id: string, surveyType: string, score: number, copies: number) =>
      Array.from({ length: copies }, (_, index) => ({
        sessionId: `${id}-${index}`,
        userId: `${id}-${index}`,
        userName: id,
        date: '2026-03-15T00:00:00Z',
        surveyType,
        assessmentPeriod: '2026 H1',
        dimensions: [{ dimensionId: 'mission', score, trend: 'stable', comment: '' }],
      }));
    vi.mocked(authenticatedFetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        responses: [
          ...counted('individual', 'individual', 3, 8),
          ...counted('workshop', 'post_workshop', 2, 1),
        ],
      }),
    });
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await user.click(await screen.findByTestId('distribution-tab'));
    await user.selectOptions(screen.getByTestId('period-filter'), '2026 H1');
    await user.click(screen.getByTestId('distribution-chart-btn'));

    const countTicks = () => {
      const chart = screen.getByTestId('distribution-chart');
      expect(within(chart).getByText('Number of responses')).toBeInTheDocument();
      const ticks = [...chart.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value')].map((node) => node.textContent ?? '');
      const values = ticks.map(Number);
      expect(values.length).toBeGreaterThan(0);
      expect(values.every((value) => Number.isInteger(value) && value >= 0)).toBe(true);
      expect(values).toContain(0);
      return values;
    };

    const individualTicks = countTicks();
    expect(Math.max(...individualTicks)).toBeGreaterThan(3);
    await user.click(screen.getByTestId('survey-type-post-workshop'));
    const workshopTicks = countTicks();
    expect(Math.max(...workshopTicks)).toBeLessThan(Math.max(...individualTicks));
  });

  it('hides Improving, Stable, and Declining labels on By Dimension cards', async () => {
    getTeamInfoCached.mockResolvedValue(TEAM_INFO);
    vi.mocked(authenticatedFetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        responses: [
          {
            sessionId: 'pw-h1',
            userId: 'pw-h1',
            userName: 'Workshop',
            date: '2026-03-15T00:00:00Z',
            surveyType: 'post_workshop',
            assessmentPeriod: '2026 H1',
            dimensions: [
              { dimensionId: 'mission', score: 1, trend: 'declining', comment: '' },
              { dimensionId: 'value', score: 3, trend: 'improving', comment: '' },
              { dimensionId: 'speed', score: 2, trend: 'stable', comment: '' },
            ],
          },
          {
            sessionId: 'pw-h2',
            userId: 'pw-h2',
            userName: 'Workshop',
            date: '2026-09-15T00:00:00Z',
            surveyType: 'post_workshop',
            assessmentPeriod: '2026 H2',
            dimensions: [
              { dimensionId: 'mission', score: 3, trend: 'improving', comment: '' },
              { dimensionId: 'value', score: 1, trend: 'declining', comment: '' },
              { dimensionId: 'speed', score: 2, trend: 'stable', comment: '' },
            ],
          },
        ],
      }),
    });
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await user.click(await screen.findByTestId('trends-tab'));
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

  it('does not download a workbook when the export data request fails', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);
    await screen.findByTestId('export-excel-btn');
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: false, status: 500 });
    await user.click(screen.getByTestId('export-excel-btn'));
    expect(await screen.findByTestId('export-error')).toHaveTextContent('Nothing was downloaded');
  });
});

describe('Team Lead survey-type controls use the shared submissions', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 8, 22));
    vi.mocked(getCurrentUser).mockReturnValue({
      id: 'lead-1',
      name: 'Taylor Lead',
      hierarchyLevelId: 'level-4',
      teamIds: ['team-1'],
    });
    getTeamInfoCached.mockResolvedValue(TEAM_INFO);
    vi.mocked(getAssessmentPeriods).mockResolvedValue(['2026 H1', '2026 H2', '2024 H1']);
    vi.mocked(authenticatedFetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        responses: [
          session('ind-h1', 'Only Individual', 'individual', '2026 H1', 1),
          session('ind-h2', 'Later Individual', 'individual', '2026 H2', 1),
          session('pw-h1', 'Only Workshop', 'post_workshop', '2026 H1', 3),
          session('pw-old', 'Old Workshop', 'post_workshop', '2024 H1', 3),
        ],
      }),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps individual and post-workshop scores apart and does not fall back across types', async () => {
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByTestId('radar-dimension-averages')).toHaveTextContent('mission=1'));
    expect(screen.getByTestId('radar-dimension-averages')).not.toHaveTextContent('mission=3');
    await user.click(screen.getByTestId('survey-type-post-workshop'));
    expect(screen.getByTestId('radar-dimension-averages')).toHaveTextContent('mission=3');
    await user.click(screen.getByTestId('survey-type-individual'));
    expect(screen.getByTestId('radar-dimension-averages')).toHaveTextContent('mission=1');

    await user.click(screen.getByTestId('distribution-tab'));
    await user.selectOptions(screen.getByTestId('period-filter'), '2026 H1');
    expect(screen.getByText('1 resp.')).toBeInTheDocument();
    expect(screen.getByText('1.0')).toBeInTheDocument();
    expect(screen.queryByText('3.0')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('survey-type-post-workshop'));
    expect(screen.getByText('3.0')).toBeInTheDocument();
    expect(screen.queryByText('1.0')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('survey-type-individual'));
    expect(screen.getByText('1.0')).toBeInTheDocument();

    await user.click(screen.getByTestId('responses-tab'));
    expect(screen.getByText('Later Individual')).toBeInTheDocument();
    expect(screen.queryByText('Only Workshop')).not.toBeInTheDocument();
    expect(screen.queryByText('Old Workshop')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByTestId('period-filter'), '2026 H1');
    expect(screen.getByText('Only Individual')).toBeInTheDocument();
    expect(screen.queryByText('Later Individual')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByTestId('period-filter'), '2024 H1');
    expect(screen.queryByText('Old Workshop')).not.toBeInTheDocument();
    expect(screen.queryByText('Only Individual')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('trends-tab'));
    expect(screen.queryByTestId('survey-type-toggle')).not.toBeInTheDocument();
    expect(screen.getByTestId('dimension-trend-mission')).toBeInTheDocument();
    expect(screen.queryByText('No trend data available')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('trends-overview-btn'));
    expect(screen.getByTestId('manager-period-bars')).toBeInTheDocument();
    expect(screen.queryByText('No post-workshop trend data for this team')).not.toBeInTheDocument();
    expect(screen.queryByText('Only Individual')).not.toBeInTheDocument();
  });
});

describe('Team Lead dashboard access denied', () => {
  const denied = "You do not have access to this team's submissions.";

  beforeEach(() => {
    vi.mocked(getCurrentUser).mockReturnValue({
      id: 'lead-1',
      name: 'Taylor Lead',
      hierarchyLevelId: 'level-4',
      teamIds: ['team-a', 'team-b'],
    });
    getTeamInfoCached.mockImplementation(async (id: string) => ({
      id,
      name: id === 'team-b' ? 'Beta Squad' : 'Alpha Squad',
      cadence: 'half-yearly',
      members: [],
    }));
    vi.mocked(getAssessmentPeriods).mockResolvedValue(['2026 H2']);
  });

  function absentEmptyCopy() {
    expect(screen.queryByText('No health data available')).not.toBeInTheDocument();
    expect(screen.queryByText('No distribution data available')).not.toBeInTheDocument();
    expect(screen.queryByText('No individual responses available')).not.toBeInTheDocument();
    expect(screen.queryByText('No trend data available')).not.toBeInTheDocument();
    expect(screen.queryByText('No post-workshop trend data for this team')).not.toBeInTheDocument();
  }

  it('shows access denied for a 403 and does not present it as an empty dashboard', async () => {
    vi.mocked(authenticatedFetch).mockImplementation((url: RequestInfo) => {
      const target = String(url);
      if (target.includes('/dashboard/individual-responses')) {
        return Promise.resolve({ ok: false, status: 403, json: async () => ({}) });
      }
      if (target.includes('/action-items')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ actionItems: [] }) });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);

    expect(await screen.findByTestId('dashboard-error-banner')).toHaveTextContent(denied);
    absentEmptyCopy();
    await user.click(screen.getByTestId('distribution-tab'));
    expect(screen.getByTestId('dashboard-error-banner')).toHaveTextContent(denied);
    absentEmptyCopy();
    await user.click(screen.getByTestId('responses-tab'));
    absentEmptyCopy();
    await user.click(screen.getByTestId('trends-tab'));
    absentEmptyCopy();
    expect(screen.queryByTestId('trends-overview-btn')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('actions-tab'));
    expect(screen.getByTestId('dashboard-error-banner')).toHaveTextContent(denied);
    expect(await screen.findByTestId('actions-tab-panel')).toBeInTheDocument();
  });

  it('hides export after a 403 and does not start an export request', async () => {
    const calls: string[] = [];
    vi.mocked(authenticatedFetch).mockImplementation((url: RequestInfo) => {
      const target = String(url);
      calls.push(target);
      if (target.includes('/dashboard/individual-responses')) {
        return Promise.resolve({ ok: false, status: 403, json: async () => ({}) });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    render(<DashboardPage />);

    expect(await screen.findByTestId('dashboard-error-banner')).toHaveTextContent(denied);
    expect(screen.queryByTestId('export-excel-btn')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /export to excel/i })).not.toBeInTheDocument();
    expect(calls.filter((target) => target.includes('/dashboard/individual-responses'))).toHaveLength(1);
    expect(calls.some((target) => target.includes('/action-items'))).toBe(false);
  });

  it('drops the previous team when the next team is denied, ignores a late success, and restores access on return', async () => {
    let releaseAlpha: () => void = () => {};
    let alphaCalls = 0;
    vi.mocked(authenticatedFetch).mockImplementation((url: RequestInfo) => {
      const target = String(url);
      if (target.includes('/dashboard/individual-responses') && target.includes('/teams/team-a/')) {
        alphaCalls += 1;
        if (alphaCalls === 1) {
          return new Promise((resolve) => {
            releaseAlpha = () => resolve({
              ok: true,
              status: 200,
              json: async () => ({ responses: [session('alpha-late', 'Alpha Late', 'individual', '2026 H2', 1)] }),
            });
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ responses: [session('alpha', 'Alpha Only', 'individual', '2026 H2', 1)] }),
        });
      }
      if (target.includes('/dashboard/individual-responses') && target.includes('/teams/team-b/')) {
        return Promise.resolve({ ok: false, status: 403, json: async () => ({}) });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ actionItems: [] }) });
    });
    const user = userEvent.setup({ delay: null });
    render(<DashboardPage />);
    await user.selectOptions(await screen.findByTestId('team-selector'), 'team-b');
    expect(await screen.findByTestId('dashboard-error-banner')).toHaveTextContent(denied);
    expect(screen.queryByTestId('export-excel-btn')).not.toBeInTheDocument();
    absentEmptyCopy();

    releaseAlpha();
    await waitFor(() => expect(screen.queryByText('Alpha Late')).not.toBeInTheDocument());
    expect(screen.getByTestId('dashboard-error-banner')).toHaveTextContent(denied);

    await user.selectOptions(screen.getByTestId('team-selector'), 'team-a');
    await user.click(screen.getByTestId('responses-tab'));
    expect(await screen.findByText('Alpha Only')).toBeInTheDocument();
    expect(screen.queryByText('Alpha Late')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-error-banner')).not.toBeInTheDocument();
    expect(screen.getByTestId('export-excel-btn')).toBeInTheDocument();
  });

  it('keeps an authorized empty response and a 404 out of the access-denied state', async () => {
    vi.mocked(authenticatedFetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ responses: [] }),
    });
    render(<DashboardPage />);
    expect(await screen.findByText('No health data available')).toBeInTheDocument();
    expect(screen.queryByText(denied)).not.toBeInTheDocument();
  });

  it('does not describe a 404 or a server error as access denied', async () => {
    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
    const { unmount } = render(<DashboardPage />);
    expect(await screen.findByText('No health data available')).toBeInTheDocument();
    expect(screen.queryByText(denied)).not.toBeInTheDocument();
    expect(screen.getByTestId('export-excel-btn')).toBeInTheDocument();
    unmount();

    vi.mocked(authenticatedFetch).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    render(<DashboardPage />);
    expect(await screen.findByTestId('dashboard-error-banner')).toHaveTextContent('Unable to load dashboard data. Please refresh the page.');
    expect(screen.queryByText(denied)).not.toBeInTheDocument();
    expect(screen.getByTestId('export-excel-btn')).toBeInTheDocument();
  });
});
