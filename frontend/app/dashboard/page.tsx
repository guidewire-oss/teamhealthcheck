'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { getCurrentUser, logout, authenticatedFetch } from '@/lib/auth';
import SwitchContextLink from '@/components/SwitchContextLink';
import { HEALTH_DIMENSIONS } from '@/lib/data';
import { getHierarchyLevel, getUserPermissions } from '@/lib/org-config';
import { LogOut, ChevronDown, BarChart3, LineChart as LineChartIcon, Users as UsersIcon, Activity, ClipboardList, LayoutGrid, List, Info, CheckCircle, Download, ListTodo, X } from 'lucide-react';
import BrandMark from '@/components/BrandMark';
import { AlertCircle } from 'lucide-react';
import { getTeamSubmissionStatus, getAssessmentPeriods, checkSurveyEligibility, TeamSubmissionStatus } from '@/lib/api/health-checks';
import { API_BASE_URL } from '@/lib/api/client';
import { getAssessmentPeriod, getCurrentYearPeriods, describePeriodOptions, parseAssessmentPeriod, toCadence, formatPeriodLabel } from '@/lib/assessment-period';
import {
  ALL_PERIODS,
  currentHalfYear,
  dashboardPeriodOptions,
  equalPeriodAverages,
  individualPeriodGroups,
  newestPeriodGroupsFirst,
  parseDashboardResponses,
  postWorkshopTrendRows,
  responseDistribution,
  scoreBandLabel,
  SurveyKind,
  DashboardSubmission,
} from '@/lib/dashboard/team-lead-metrics';
import { createTeamLeadExport, teamLeadExportFileName } from '@/lib/dashboard/team-lead-export';
import { downloadStyledWorkbook } from '@/lib/dashboard/styled-workbook';
import DashboardControlRow from '@/components/dashboard/DashboardControlRow';
import IndividualResponsesPanel from '@/components/dashboard/IndividualResponsesPanel';
import DimensionTrendCards from '@/components/dashboard/DimensionTrendCards';
import ManagerPeriodBars from '@/components/dashboard/ManagerPeriodBars';
import { dimensionTrendSeries } from '@/lib/dashboard/manager-summary';
import { getTeamInfoCached } from '@/lib/api/teams';
import { formatScore } from '@/lib/format';
import { RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import OnboardingModal from '@/components/OnboardingModal';
import ActionItemsTab from '@/components/ActionItemsTab';
import DocsLink from '@/components/DocsLink';

type TabType = 'radar' | 'distribution' | 'responses' | 'trends' | 'actions';

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<TabType>('radar');
  const [showUserInfo, setShowUserInfo] = useState(false);
  const [teamId, setTeamId] = useState<string>('');

  // Completed sessions for the selected pod. Each tab filters this list independently.
  const [submissions, setSubmissions] = useState<DashboardSubmission[]>([]);
  const [loading, setLoading] = useState(true);
  const [radarSurveyType, setRadarSurveyType] = useState<SurveyKind>('individual');
  const [distributionSurveyType, setDistributionSurveyType] = useState<SurveyKind>('individual');
  const [distributionPeriod, setDistributionPeriod] = useState(() => currentHalfYear());
  const [responsesPeriod, setResponsesPeriod] = useState(() => currentHalfYear());
  const [assessmentPeriodOptions, setAssessmentPeriodOptions] = useState<string[]>([]);
  // Assessment period for the Take Survey / Post-Workshop Survey buttons.
  // It follows the pod cadence and is not one of the chart-tab filters.
  const [takeSurveyPeriod, setTakeSurveyPeriod] = useState<string>('');
  const [autoTakeSurveyPeriod, setAutoTakeSurveyPeriod] = useState<string>('');
  const [teamCadence, setTeamCadence] = useState<string>('half-yearly');
  // Which survey flow the period-selection modal is being shown for, or null when closed.
  const [pendingSurveyType, setPendingSurveyType] = useState<'individual' | 'post_workshop' | null>(null);
  // True while the pre-open eligibility check is in flight.
  const [checkingEligibility, setCheckingEligibility] = useState(false);
  // Set when the eligibility check says the chosen period can't be started; renders an info
  // modal instead of opening the survey. "duplicate" means this scope already submitted that
  // period; "not_open" means the period isn't open for submission (not yet started, already
  // over, or not a valid period).
  const [blockedInfo, setBlockedInfo] = useState<{
    reason: 'duplicate' | 'not_open' | 'not_enrolled';
    surveyType: 'individual' | 'post_workshop';
    submittedPeriod: string;
    nextEligiblePeriod: string;
  } | null>(null);
  const [submissionStatus, setSubmissionStatus] = useState<TeamSubmissionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [responseView, setResponseView] = useState<'matrix' | 'cards'>('matrix');
  const [teamOptions, setTeamOptions] = useState<{id: string, name: string}[]>([]);
  const [teamName, setTeamName] = useState('');
  const [teamMembers, setTeamMembers] = useState<{id: string, name: string}[]>([]);
  const [brandingName, setBrandingName] = useState<string>('');
  const [brandingLogo, setBrandingLogo] = useState<string | null>(null);
  const [collapsedCards, setCollapsedCards] = useState<Set<string>>(new Set());
  const [distributionView, setDistributionView] = useState<'chart' | 'breakdown'>('breakdown');
  const [trendsView, setTrendsView] = useState<'overview' | 'dimensions'>('dimensions');
  const [showOnboarding, setShowOnboarding] = useState(false);
  const submissionRequest = useRef(0);
  const teamInfoRequest = useRef(0);
  const appliedCardScope = useRef('');

  useEffect(() => {
    const currentUser = getCurrentUser();
    if (!currentUser) {
      router.push('/login');
      return;
    }
    setUser(currentUser);
    if (!localStorage.getItem(`onboarding_complete:${currentUser.id}`)) {
      setShowOnboarding(true);
    }

    // Fetch branding from public config endpoint
    fetch(`${API_BASE_URL}/api/v1/config`)
      .then(res => res.json())
      .then(data => {
        if (data.companyName) setBrandingName(data.companyName);
        if (data.logoURL) setBrandingLogo(data.logoURL);
      })
      .catch(() => {});

    // Get the team ID from user's first team
    if (currentUser.teamIds && currentUser.teamIds.length > 0) {
      const firstTeamId = currentUser.teamIds[0];
      setTeamId(firstTeamId);
      loadSubmissions(firstTeamId);
      // Fetch team info for cadence, members, and submission status
      loadTeamInfo(firstTeamId);

      // Fetch team names for multi-team selector
      if (currentUser.teamIds.length > 1) {
        Promise.all(
          currentUser.teamIds.map((tid: string) =>
            getTeamInfoCached(tid).then(info => ({ id: info.id, name: info.name })).catch(() => ({ id: tid, name: tid }))
          )
        ).then(setTeamOptions);
      }
    } else {
      setLoading(false);
    }
  }, [router]);

  // Fetch assessment period options from database
  useEffect(() => {
    getAssessmentPeriods()
      .then(setAssessmentPeriodOptions)
      .catch((err) => console.error('Failed to fetch assessment periods:', err));
  }, []);

  const loadSubmissions = async (forTeamId: string) => {
    const requestId = ++submissionRequest.current;
    setLoading(true);
    setError(null);
    setAccessDenied(false);
    setSubmissions([]);
    try {
      const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/teams/${forTeamId}/dashboard/individual-responses`);
      if (requestId !== submissionRequest.current) return;
      if (!response.ok) {
        if (response.status === 403) {
          setAccessDenied(true);
          setError("You do not have access to this team's submissions.");
        } else if (response.status >= 500) {
          setError('Unable to load dashboard data. Please refresh the page.');
        }
        setSubmissions([]);
        return;
      }
      const payload = await response.json();
      if (requestId !== submissionRequest.current) return;
      setSubmissions(parseDashboardResponses(payload));
    } catch (err) {
      if (requestId !== submissionRequest.current) return;
      console.error('Error fetching dashboard data:', err);
      setError('Unable to load dashboard data. Please refresh the page.');
      setSubmissions([]);
    } finally {
      if (requestId === submissionRequest.current) setLoading(false);
    }
  };

  const handleTeamChange = (newTeamId: string) => {
    // Clear stale data before switching so a failed or late reload cannot show the previous pod.
    setSubmissions([]);
    setSubmissionStatus(null);
    setError(null);
    setExportError(null);
    setTeamId(newTeamId);
    setTeamName('');
    loadSubmissions(newTeamId);
    loadTeamInfo(newTeamId);
  };

  const loadTeamInfo = (forTeamId: string) => {
    const requestId = ++teamInfoRequest.current;
    const loadStatus = (period: string) => {
      getTeamSubmissionStatus(forTeamId, period)
        .then((status) => {
          if (requestId !== teamInfoRequest.current) return;
          setSubmissionStatus(status);
        })
        .catch((err) => {
          if (requestId !== teamInfoRequest.current) return;
          console.error('Failed to fetch submission status:', err);
        });
    };
    getTeamInfoCached(forTeamId)
      .then((teamInfo) => {
        if (requestId !== teamInfoRequest.current) return;
        setTeamName(teamInfo.name);
        setTeamMembers(teamInfo.members.map(m => ({ id: m.id, name: m.fullName })));
        setTeamCadence(teamInfo.cadence);
        const currentPeriod = getAssessmentPeriod(new Date(), toCadence(teamInfo.cadence));
        setAutoTakeSurveyPeriod(currentPeriod);
        setTakeSurveyPeriod(currentPeriod);
        loadStatus(currentPeriod);
      })
      .catch(() => {
        if (requestId !== teamInfoRequest.current) return;
        setTeamMembers([]);
        loadStatus(getAssessmentPeriod(new Date()));
      });
  };

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  // Builds the /survey URL for the "Take Survey" / "Post-Workshop Survey" buttons, carrying the
  // Team Lead's selected assessment period (falls back to auto-detection if somehow invalid/empty).
  const buildSurveyUrl = (surveyType?: 'post_workshop') => {
    const params = new URLSearchParams();
    if (teamId) params.set('team', teamId);
    if (surveyType) params.set('type', surveyType);
    if (takeSurveyPeriod && parseAssessmentPeriod(takeSurveyPeriod)) params.set('period', takeSurveyPeriod);
    const query = params.toString();
    return query ? `/survey?${query}` : '/survey';
  };

  // Called from the period-selection modal's confirm button. Checks whether the chosen period
  // can be started before opening the survey: Individual surveys are scoped to the Team Lead's
  // own user ID, post-workshop surveys to the selected team. If the eligibility check itself
  // fails (e.g. network error), we fail open and let the authoritative server-side check at
  // submit time (409 Conflict) be the backstop, rather than blocking a legitimate submission.
  const handleConfirmSurvey = async () => {
    if (!pendingSurveyType || !user) return;
    const surveyType = pendingSurveyType;
    const openSurvey = () => {
      setPendingSurveyType(null);
      router.push(buildSurveyUrl(surveyType === 'post_workshop' ? 'post_workshop' : undefined));
    };

    // A post-workshop check is about a team, so without one there is nothing to ask the server.
    if (surveyType === 'post_workshop' && !teamId) {
      openSurvey();
      return;
    }

    setCheckingEligibility(true);
    try {
      const result = await checkSurveyEligibility(
        surveyType === 'post_workshop'
          ? { surveyType, assessmentPeriod: takeSurveyPeriod, teamId: teamId as string }
          : { surveyType, assessmentPeriod: takeSurveyPeriod, userId: user.id, teamId: teamId || undefined },
      );

      if (!result.eligible) {
        // Only a "duplicate" reason means this scope already submitted the period. Any other
        // reason (not yet open, already over, invalid) must not reuse that wording:
        // submittedPeriod and nextEligiblePeriod are empty then, so it would claim a
        // submission that never happened and point to a blank "next survey".
        setPendingSurveyType(null);
        setBlockedInfo(
          result.reason === 'participation_disabled'
            ? {
                reason: 'not_enrolled',
                surveyType,
                submittedPeriod: '',
                nextEligiblePeriod: '',
              }
            : result.reason === 'duplicate'
            ? {
                reason: 'duplicate',
                surveyType,
                submittedPeriod: result.submittedPeriod || formatPeriodLabel(takeSurveyPeriod),
                nextEligiblePeriod: result.nextEligiblePeriod || '',
              }
            : {
                reason: 'not_open',
                surveyType,
                submittedPeriod: formatPeriodLabel(takeSurveyPeriod),
                nextEligiblePeriod: '',
              },
        );
        return;
      }

      openSurvey();
    } catch {
      // Fail open: proceed to the survey. The submit-time 409 check remains authoritative.
      openSurvey();
    } finally {
      setCheckingEligibility(false);
    }
  };

  // All useMemo hooks must be called unconditionally — before any early return.
  const periodOptions = useMemo(
    () => dashboardPeriodOptions(assessmentPeriodOptions),
    [assessmentPeriodOptions],
  );
  const periodLabels = useMemo(() => describePeriodOptions(periodOptions), [periodOptions]);
  const dimensionRefs = useMemo(
    () => HEALTH_DIMENSIONS.map((dimension) => ({ id: dimension.id, name: dimension.name })),
    [],
  );
  const radarAverages = useMemo(
    () => equalPeriodAverages(submissions, radarSurveyType, dimensionRefs),
    [submissions, radarSurveyType, dimensionRefs],
  );
  const radarChartData = useMemo(
    () => radarAverages
      .filter((average) => average.averageScore != null)
      .map((average) => ({ dimension: average.dimension, averageScore: average.averageScore as number })),
    [radarAverages],
  );
  const distributionResult = useMemo(
    () => responseDistribution(submissions, distributionSurveyType, distributionPeriod, dimensionRefs),
    [submissions, distributionSurveyType, distributionPeriod, dimensionRefs],
  );
  const breakdownData = useMemo(
    () => [...distributionResult.rows].sort((a, b) => (a.healthScore ?? 0) - (b.healthScore ?? 0)),
    [distributionResult],
  );
  const responseGroups = useMemo(() => {
    const groups = individualPeriodGroups(submissions, responsesPeriod);
    return responsesPeriod === ALL_PERIODS ? newestPeriodGroupsFirst(groups) : groups;
  }, [submissions, responsesPeriod]);
  const trendPeriods = useMemo(
    () => postWorkshopTrendRows(submissions, dimensionRefs).map((row) => ({
      period: row.period,
      scores: row.values,
    })),
    [submissions, dimensionRefs],
  );
  const dimensionTrends = useMemo(() => dimensionTrendSeries(trendPeriods), [trendPeriods]);
  const responseScopeKey = `${teamId}|${responsesPeriod}|${responseView}`;

  useEffect(() => {
    if (loading) return;
    // Leaving Cards forgets the applied default so coming back applies it once.
    // A later click is left alone until the period, pod, or view changes again.
    if (responseView !== 'cards') {
      appliedCardScope.current = '';
      return;
    }
    if (appliedCardScope.current === responseScopeKey) return;
    appliedCardScope.current = responseScopeKey;
    const ids = responseGroups.flatMap((group) => group.submissions.map((submission) => submission.sessionId));
    setCollapsedCards(responsesPeriod === ALL_PERIODS ? new Set(ids) : new Set());
  }, [responseScopeKey, responseView, loading, responseGroups, responsesPeriod]);

  const takeSurveyPeriodOptions = useMemo(() => {
    // Only periods from the current year can still be started; the backend rejects anything
    // older as "past_period", so offering it would only set the Team Lead up to fail.
    const options = getCurrentYearPeriods(toCadence(teamCadence));
    return options.includes(takeSurveyPeriod) ? options : [takeSurveyPeriod, ...options];
  }, [teamCadence, takeSurveyPeriod]);

  if (!user) return null;

  const userLevel = getHierarchyLevel(user.hierarchyLevelId || '');
  const userPermissions = getUserPermissions(user);

  const getAvgBadgeStyle = (avg: number): { backgroundColor: string; color: string } =>
    avg >= 2.5
      ? { backgroundColor: '#D1FAE5', color: '#065F46' }
      : avg >= 1.5
      ? { backgroundColor: '#FEF3C7', color: '#92400E' }
      : { backgroundColor: '#FEE2E2', color: '#991B1B' };

  const handleExportToExcel = async () => {
    if (!teamId || accessDenied) return;
    const podName = teamName || teamOptions.find((team) => team.id === teamId)?.name || teamId;
    const settings = {
      podName,
      radarSurveyType,
      distributionSurveyType,
      distributionPeriod,
      responsesPeriod,
    };
    const requestedTeamId = teamId;
    setExportError(null);
    try {
      const workbook = await createTeamLeadExport({
        settings,
        loadSubmissions: async () => {
          const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/teams/${requestedTeamId}/dashboard/individual-responses`);
          if (!response.ok) throw new Error(`Failed to load survey data (${response.status})`);
          return response.json();
        },
        loadActionItems: async () => {
          const response = await authenticatedFetch(`${API_BASE_URL}/api/v1/teams/${requestedTeamId}/action-items`);
          if (!response.ok) throw new Error(`Failed to load action items (${response.status})`);
          const data = await response.json();
          if (!data || !Array.isArray(data.actionItems)) throw new Error('Action items response is incomplete');
          return data.actionItems;
        },
      });
      downloadStyledWorkbook(workbook, teamLeadExportFileName(podName));
    } catch (err) {
      console.error('Export failed:', err);
      setExportError('Export failed before the workbook was created. Nothing was downloaded.');
    }
  };

  const toggleResponseCard = (sessionId: string) => {
    setCollapsedCards((prev) => {
      const next = new Set(prev);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  };

  const toggleAllResponseCards = () => {
    const ids = responseGroups.flatMap((group) => group.submissions.map((submission) => submission.sessionId));
    setCollapsedCards((prev) => (prev.size === ids.length ? new Set() : new Set(ids)));
  };

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white shadow-sm border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-start">
            <div className="min-w-0">
              <BrandMark logoUrl={brandingLogo} companyName={brandingName} size="header" className="mb-2" />
              <h1 className="text-2xl font-bold text-gray-900">Team Lead Dashboard</h1>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <p className="text-gray-500">Health Metrics</p>
                {teamOptions.length > 1 && (
                  <select
                    data-testid="team-selector"
                    value={teamId}
                    onChange={(e) => handleTeamChange(e.target.value)}
                    className="ml-2 px-2 py-1 text-sm border border-gray-300 rounded-lg text-gray-700 focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  >
                    {teamOptions.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="flex items-center gap-4 flex-wrap">
              {/* Take Survey Button */}
              <button
                onClick={() => setPendingSurveyType('individual')}
                data-testid="take-survey-button"
                className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg transition-colors duration-150 hover:bg-blue-700 active:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                <ClipboardList className="w-4 h-4" />
                Take Survey
              </button>

              {/* Post-Workshop Survey Button */}
              {submissionStatus?.postWorkshopExists ? (
                <span
                  data-testid="post-workshop-submitted-badge"
                  className="flex items-center gap-2 px-4 py-2 bg-green-50 text-green-700 rounded-lg border border-green-200"
                >
                  <CheckCircle className="w-4 h-4" />
                  Workshop Submitted
                </span>
              ) : (
                <button
                  onClick={() => setPendingSurveyType('post_workshop')}
                  data-testid="post-workshop-survey-button"
                  title="Record your team's workshop consensus"
                  className="flex items-center gap-2 px-4 py-2 rounded-lg transition-colors duration-150 bg-amber-500 text-gray-900 hover:bg-amber-600 active:bg-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2"
                >
                  <ClipboardList className="w-4 h-4" />
                  Post-Workshop Survey
                </button>
              )}

              <div className="relative">
                <button
                  onClick={() => setShowUserInfo(!showUserInfo)}
                  className="flex items-center gap-2 px-4 py-2 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
                >
                  <div
                    className="w-3 h-3 rounded-full"
                    style={{ backgroundColor: userLevel?.color }}
                  />
                  <div className="text-right">
                    <p className="text-sm font-semibold text-gray-900">{user.name}</p>
                    <p className="text-xs text-gray-500">{userLevel?.name}</p>
                  </div>
                  <ChevronDown className="w-4 h-4" />
                </button>

                {showUserInfo && (
                  <div className="absolute right-0 mt-2 w-64 bg-white rounded-lg shadow-lg border p-4 z-10">
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-gray-500">Level:</span>
                        <span className="font-medium">{userLevel?.name}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Teams:</span>
                        <span className="font-medium">{user.teamIds?.length || 0}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <DocsLink />
              <SwitchContextLink />
              <button
                onClick={handleLogout}
                className="flex items-center gap-2 px-4 py-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                Logout
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 py-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold text-gray-900">Team Health Overview</h2>
          {userPermissions.canExportData && teamId && !accessDenied && (
            <div className="flex flex-col items-stretch gap-2 sm:items-end">
              <button
                data-testid="export-excel-btn"
                onClick={handleExportToExcel}
                className="flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-green-700"
              >
                <Download className="h-4 w-4" />
                Export to Excel
              </button>
              {exportError && (
                <p data-testid="export-error" className="max-w-sm text-sm text-red-700">{exportError}</p>
              )}
            </div>
          )}
        </div>

        {/* Tabs */}
        <div className="bg-white rounded-xl shadow-sm border mb-8">
          <div className="border-b">
            <div className="flex gap-2 p-2">
              <button
                data-testid="radar-tab"
                onClick={() => setActiveTab('radar')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
                  activeTab === 'radar'
                    ? 'bg-indigo-50 text-indigo-600 font-medium'
                    : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                <Activity className="w-4 h-4" />
                Radar Chart
              </button>
              <button
                data-testid="distribution-tab"
                onClick={() => setActiveTab('distribution')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
                  activeTab === 'distribution'
                    ? 'bg-indigo-50 text-indigo-600 font-medium'
                    : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                <BarChart3 className="w-4 h-4" />
                Response Distribution
              </button>
              <button
                data-testid="responses-tab"
                onClick={() => setActiveTab('responses')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
                  activeTab === 'responses'
                    ? 'bg-indigo-50 text-indigo-600 font-medium'
                    : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                <UsersIcon className="w-4 h-4" />
                Individual Responses
              </button>
              <button
                data-testid="trends-tab"
                onClick={() => setActiveTab('trends')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
                  activeTab === 'trends'
                    ? 'bg-indigo-50 text-indigo-600 font-medium'
                    : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                <LineChartIcon className="w-4 h-4" />
                Trends
              </button>
              <button
                data-testid="actions-tab"
                onClick={() => setActiveTab('actions')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
                  activeTab === 'actions'
                    ? 'bg-indigo-50 text-indigo-600 font-medium'
                    : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                <ListTodo className="w-4 h-4" />
                Actions
              </button>
            </div>
          </div>

          {/* Error Banner */}
          {error && (
            <div data-testid="dashboard-error-banner" className="mx-6 mt-4 flex items-center gap-2 text-red-700 text-sm bg-red-50 border border-red-200 p-3 rounded-lg">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Tab Content */}
          <div className="p-6">
            {!accessDenied && activeTab !== 'distribution' && activeTab !== 'responses' && (
              <DashboardControlRow
                showScoreBands={activeTab === 'radar'}
                showSurveyType={activeTab === 'radar'}
                surveyType={radarSurveyType}
                onSurveyTypeChange={setRadarSurveyType}
                periodMode="hidden"
                period={responsesPeriod}
                onPeriodChange={setResponsesPeriod}
                periodOptions={periodOptions}
                periodLabels={periodLabels}
              />
            )}
            {!accessDenied && activeTab === 'distribution' && (
              <>
                <DashboardControlRow
                  spread
                  showScoreBands={false}
                  showSurveyType
                  surveyType={distributionSurveyType}
                  onSurveyTypeChange={setDistributionSurveyType}
                  periodMode="single"
                  period={distributionPeriod}
                  onPeriodChange={setDistributionPeriod}
                  periodOptions={periodOptions}
                  periodLabels={periodLabels}
                />
                <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-xl font-semibold text-gray-900">Response Distribution</h2>
                    {!loading && distributionView === 'breakdown' && distributionResult.rows.length > 0 && (
                      <p className="text-xs text-gray-400 mt-0.5">Sorted by health score — most attention needed first</p>
                    )}
                  </div>
                  {!loading && distributionResult.rows.length > 0 && (
                    <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-lg">
                      <button
                        data-testid="distribution-breakdown-btn"
                        onClick={() => setDistributionView('breakdown')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                          distributionView === 'breakdown'
                            ? 'bg-white text-indigo-600 shadow-sm'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        <List className="w-4 h-4" />
                        By Dimension
                      </button>
                      <button
                        data-testid="distribution-chart-btn"
                        onClick={() => setDistributionView('chart')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                          distributionView === 'chart'
                            ? 'bg-white text-indigo-600 shadow-sm'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        <BarChart3 className="w-4 h-4" />
                        Chart
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
            {loading ? (
              <div className="flex justify-center items-center py-12">
                <div className="text-gray-500">Loading...</div>
              </div>
            ) : (
              <>
                {/* Radar Chart Tab */}
                {!accessDenied && activeTab === 'radar' && (
                  <div data-testid="radar-chart-section">
                    <h2 className="text-xl font-semibold text-gray-900 mb-4">Team Health Overview</h2>
                    <p className="sr-only" data-testid="radar-dimension-averages">
                      {radarAverages.map((average) => `${average.dimensionId}=${average.averageScore ?? 'none'}`).join(' ')}
                    </p>
                    {radarChartData.length > 0 ? (
                      <div data-testid="radar-chart" style={{ width: '100%', height: 500 }}>
                      <ResponsiveContainer width="100%" height={500}>
                        <RadarChart data={radarChartData}>
                          <PolarGrid />
                          <PolarAngleAxis dataKey="dimension" />
                          <Radar
                            name="Health Score"
                            dataKey="averageScore"
                            stroke="#6366f1"
                            fill="#6366f1"
                            fillOpacity={0.6}
                          />
                          <PolarRadiusAxis domain={[0, 3]} tick={{ fill: '#334155', fontSize: 12, fontWeight: 600 }} />
                          <Tooltip
                            formatter={(value: number, name: string) => [formatScore(Number(value)), name]}
                            itemStyle={{ color: '#000000' }}
                          />
                          <Legend />
                        </RadarChart>
                      </ResponsiveContainer>
                      </div>
                    ) : (
                      <p className="text-gray-500 text-center py-12">No health data available</p>
                    )}
                  </div>
                )}

                {/* Distribution Tab */}
                {!accessDenied && activeTab === 'distribution' && (
                  <div data-testid="distribution-chart-section">
                    {distributionResult.rows.length > 0 ? (
                      <>
                        {distributionView === 'breakdown' ? (
                          /* By Dimension: horizontal stacked percentage bars */
                          <div className="space-y-2.5">
                            {breakdownData.map((d) => (
                              <div key={d.dimension} className="flex items-center gap-3">
                                <span
                                  className="text-sm text-gray-700 w-36 flex-shrink-0 text-right truncate font-medium"
                                  title={d.dimension}
                                >
                                  {d.dimension}
                                </span>
                                <div className="flex-1 flex h-7 rounded-md overflow-hidden text-xs font-semibold min-w-0">
                                  {d.greenPct > 0 && (
                                    <div
                                      className="flex items-center justify-center text-white"
                                      style={{ width: `${d.greenPct}%`, backgroundColor: '#10B981' }}
                                      title={`Green: ${d.green} (${d.greenPct.toFixed(0)}%)`}
                                    >
                                      {d.greenPct >= 10 ? `${d.greenPct.toFixed(0)}%` : ''}
                                    </div>
                                  )}
                                  {d.yellowPct > 0 && (
                                    <div
                                      className="flex items-center justify-center text-white"
                                      style={{ width: `${d.yellowPct}%`, backgroundColor: '#F59E0B' }}
                                      title={`Yellow: ${d.yellow} (${d.yellowPct.toFixed(0)}%)`}
                                    >
                                      {d.yellowPct >= 10 ? `${d.yellowPct.toFixed(0)}%` : ''}
                                    </div>
                                  )}
                                  {d.redPct > 0 && (
                                    <div
                                      className="flex items-center justify-center text-white"
                                      style={{ width: `${d.redPct}%`, backgroundColor: '#EF4444' }}
                                      title={`Red: ${d.red} (${d.redPct.toFixed(0)}%)`}
                                    >
                                      {d.redPct >= 10 ? `${d.redPct.toFixed(0)}%` : ''}
                                    </div>
                                  )}
                                </div>
                                <span
                                  className="inline-block px-2 py-0.5 rounded-full text-xs font-semibold text-center flex-shrink-0"
                                  style={d.healthScore == null ? undefined : getAvgBadgeStyle(d.healthScore)}
                                  title={d.healthScore == null ? undefined : scoreBandLabel(d.healthScore)}
                                >
                                  {d.healthScore == null ? '—' : d.healthScore.toFixed(1)}
                                </span>
                                <span className="text-xs text-gray-400 w-14 text-right flex-shrink-0">
                                  {d.total} resp.
                                </span>
                              </div>
                            ))}
                            {/* Legend */}
                            <div className="flex items-center gap-5 mt-5 pt-4 border-t border-gray-100 text-xs text-gray-500">
                              <div className="flex items-center gap-1.5">
                                <span className="w-3 h-3 rounded-sm inline-block" style={{ backgroundColor: '#10B981' }} />
                                Green (Good)
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="w-3 h-3 rounded-sm inline-block" style={{ backgroundColor: '#F59E0B' }} />
                                Yellow (Medium)
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="w-3 h-3 rounded-sm inline-block" style={{ backgroundColor: '#EF4444' }} />
                                Red (Poor)
                              </div>
                              <span className="ml-auto text-gray-400">Score = weighted average (3·green + 2·yellow + 1·red)</span>
                            </div>
                          </div>
                        ) : (
                          /* Chart view — original grouped bar chart */
                          <div data-testid="distribution-chart" style={{ width: '100%', height: 500 }}>
                          <ResponsiveContainer width="100%" height={500}>
                            <BarChart data={distributionResult.rows} margin={{ top: 8, right: 16, left: 16, bottom: 80 }}>
                              <CartesianGrid strokeDasharray="3 3" />
                              <XAxis
                                dataKey="dimension"
                                interval={0}
                                angle={-35}
                                textAnchor="end"
                                tick={{ fontSize: 12, fill: '#374151' }}
                                height={80}
                              />
                              <YAxis
                                allowDecimals={false}
                                domain={[0, 'auto']}
                                width={72}
                                tick={{ fontSize: 12, fill: '#374151' }}
                                tickMargin={4}
                                label={{
                                  value: 'Number of responses',
                                  angle: -90,
                                  position: 'insideLeft',
                                  style: { textAnchor: 'middle', fill: '#374151', fontSize: 13 },
                                }}
                              />
                              <Tooltip />
                              <Legend verticalAlign="top" />
                              <Bar dataKey="red" fill="#EF4444" name="Red (Poor)" />
                              <Bar dataKey="yellow" fill="#F59E0B" name="Yellow (Medium)" />
                              <Bar dataKey="green" fill="#10B981" name="Green (Good)" />
                            </BarChart>
                          </ResponsiveContainer>
                          </div>
                        )}
                      </>

                    ) : (
                      <p className="text-gray-500 text-center py-12">No distribution data available</p>
                    )}
                  </div>
                )}

                {!accessDenied && activeTab === 'responses' && (
                  <IndividualResponsesPanel
                    groups={responseGroups}
                    periodControl={
                      <DashboardControlRow
                        embedded
                        showScoreBands={false}
                        showSurveyType={false}
                        surveyType={radarSurveyType}
                        onSurveyTypeChange={setRadarSurveyType}
                        periodMode="with-all"
                        period={responsesPeriod}
                        onPeriodChange={setResponsesPeriod}
                        periodOptions={periodOptions}
                        periodLabels={periodLabels}
                      />
                    }
                    responseView={responseView}
                    onResponseViewChange={setResponseView}
                    collapsedCards={collapsedCards}
                    onToggleCard={toggleResponseCard}
                    onToggleAll={toggleAllResponseCards}
                  />
                )}


                {/* Trends Tab */}
                {!accessDenied && activeTab === 'trends' && (
                  <div data-testid="trends-chart-section">
                    <div className="flex justify-between items-center mb-6">
                      <div>
                        <h2 className="text-xl font-semibold text-gray-900">Health Trends Over Time</h2>
                        {trendsView === 'dimensions' && dimensionTrends.length > 0 && (
                          <p className="text-xs text-gray-400 mt-0.5 flex items-center gap-1">
                            <Info className="w-3 h-3 flex-shrink-0" />
                            Hover over a dot to see the assessment period and score
                          </p>
                        )}
                        {trendsView === 'overview' && (
                          <p className="text-xs text-gray-400 mt-0.5">
                            Completed post-workshop scores for this pod, latest four evaluated periods
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-lg">
                        <button
                          type="button"
                          data-testid="trends-dimensions-btn"
                          aria-pressed={trendsView === 'dimensions'}
                          onClick={() => setTrendsView('dimensions')}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                            trendsView === 'dimensions'
                              ? 'bg-white text-indigo-600 shadow-sm'
                              : 'text-gray-600 hover:text-gray-900'
                          }`}
                        >
                          <LayoutGrid className="w-4 h-4" />
                          By Dimension
                        </button>
                        <button
                          type="button"
                          data-testid="trends-overview-btn"
                          aria-pressed={trendsView === 'overview'}
                          onClick={() => setTrendsView('overview')}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                            trendsView === 'overview'
                              ? 'bg-white text-indigo-600 shadow-sm'
                              : 'text-gray-600 hover:text-gray-900'
                          }`}
                        >
                          <LineChartIcon className="w-4 h-4" />
                          Overview
                        </button>
                      </div>
                    </div>
                    {trendsView === 'overview' ? (
                      <div data-testid="trends-chart">
                        <ManagerPeriodBars key={teamId} periods={trendPeriods} />
                      </div>
                    ) : (
                      <DimensionTrendCards key={teamId} cards={dimensionTrends} />
                    )}
                  </div>
                )}


                {/* Actions Tab */}
                {activeTab === 'actions' && (
                  <div data-testid="actions-tab-panel">
                    <ActionItemsTab
                      teamId={teamId}
                      assessmentPeriod=""
                      defaultDimensionId={
                        radarAverages.some((average) => average.averageScore != null)
                          ? [...radarAverages]
                              .filter((average) => average.averageScore != null)
                              .sort((a, b) => (a.averageScore as number) - (b.averageScore as number))[0]?.dimensionId
                          : undefined
                      }
                      teamMembers={teamMembers}
                      canEdit={true}
                      currentUserId={user.id}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {showOnboarding && user && (
        <OnboardingModal
          userLevel={user.hierarchyLevelId}
          onDismiss={() => {
            localStorage.setItem(`onboarding_complete:${user.id}`, 'true');
            setShowOnboarding(false);
          }}
        />
      )}
      {pendingSurveyType && (
        <div
          data-testid="period-selection-modal"
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="period-selection-modal-title"
            className="bg-white text-gray-900 rounded-2xl shadow-2xl border-2 border-blue-200 w-full sm:w-[600px] max-w-full p-6 sm:p-8"
          >
            <div className="flex justify-between items-start mb-6">
              <h3 id="period-selection-modal-title" className="text-xl font-semibold text-gray-900">
                Select assessment period
              </h3>
              <button
                data-testid="period-selection-close-button"
                onClick={() => setPendingSurveyType(null)}
                aria-label="Close"
                className="text-gray-400 hover:text-gray-600 rounded-full p-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <label htmlFor="take-survey-period-select" className="block text-sm font-semibold text-gray-700 mb-2">
              Assessment period
            </label>
            <div className="relative mb-8">
              <select
                id="take-survey-period-select"
                data-testid="take-survey-period-select"
                aria-label="Assessment period"
                value={takeSurveyPeriod}
                onChange={(e) => setTakeSurveyPeriod(e.target.value)}
                className="w-full appearance-none pl-4 pr-10 py-3 text-base font-medium bg-white text-gray-900 border-2 border-gray-300 rounded-lg shadow-sm transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 cursor-pointer"
              >
                {takeSurveyPeriodOptions.map((p) => (
                  <option key={p} value={p}>
                    {formatPeriodLabel(p)}{p === autoTakeSurveyPeriod ? ' (current)' : ''}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-5 h-5 text-gray-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-3">
              <button
                data-testid="period-selection-cancel-button"
                onClick={() => setPendingSurveyType(null)}
                className="px-5 py-3 text-base font-medium whitespace-nowrap rounded-lg bg-gray-100 text-gray-700 transition-colors duration-150 hover:bg-gray-200 active:bg-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400 focus-visible:ring-offset-2"
              >
                Cancel
              </button>
              <button
                data-testid="period-selection-confirm-button"
                onClick={handleConfirmSurvey}
                disabled={checkingEligibility}
                className={`px-6 py-3 text-base font-semibold whitespace-nowrap rounded-lg shadow-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-70 disabled:cursor-not-allowed ${
                  pendingSurveyType === 'post_workshop'
                    ? 'bg-amber-500 text-gray-900 hover:bg-amber-600 active:bg-amber-700 focus-visible:ring-amber-400'
                    : 'bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800 focus-visible:ring-blue-500'
                }`}
              >
                {checkingEligibility
                  ? 'Checking...'
                  : pendingSurveyType === 'post_workshop' ? 'Take Post-Workshop Survey' : 'Take Survey'}
              </button>
            </div>
          </div>
        </div>
      )}
      {blockedInfo && (
        <div
          data-testid="duplicate-submission-modal"
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="duplicate-submission-modal-title"
            className="bg-white text-gray-900 rounded-2xl shadow-2xl border-2 border-amber-200 w-full sm:w-[600px] max-w-full p-6 sm:p-8"
          >
            <div className="flex justify-between items-start mb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
                  <AlertCircle className="w-5 h-5 text-amber-600" />
                </div>
                <h3 id="duplicate-submission-modal-title" className="text-xl font-semibold text-gray-900">
                  {blockedInfo.reason === 'duplicate'
                    ? 'Already Submitted'
                    : blockedInfo.reason === 'not_enrolled'
                    ? 'Team Not Opted In'
                    : 'Period Not Available'}
                </h3>
              </div>
              <button
                data-testid="duplicate-submission-close-icon"
                onClick={() => setBlockedInfo(null)}
                aria-label="Close"
                className="text-gray-400 hover:text-gray-600 rounded-full p-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div data-testid="duplicate-submission-message">
              {blockedInfo.reason === 'duplicate' ? (
                <>
                  <p className="text-base text-gray-700 leading-relaxed mb-2">
                    {blockedInfo.surveyType === 'post_workshop' ? 'Your team has' : 'You have'} already submitted the{' '}
                    <span className="font-semibold">
                      {blockedInfo.surveyType === 'post_workshop' ? 'Post-Workshop Survey' : 'Individual Survey'}
                    </span>{' '}
                    for <span className="font-semibold">{blockedInfo.submittedPeriod}</span>.
                  </p>
                  {blockedInfo.nextEligiblePeriod && (
                    <p className="text-base text-gray-700 leading-relaxed mb-8">
                      Your next survey is scheduled for{' '}
                      <span className="font-semibold">{blockedInfo.nextEligiblePeriod}</span>.
                    </p>
                  )}
                </>
              ) : blockedInfo.reason === 'not_enrolled' ? (
                <p className="text-base text-gray-700 leading-relaxed mb-8" data-testid="not-enrolled-message">
                  Your team is not opted in to Team Health Check, so surveys are not available.
                  Please contact your team lead or an administrator if this looks wrong.
                </p>
              ) : (
                <p className="text-base text-gray-700 leading-relaxed mb-8">
                  <span className="font-semibold">{blockedInfo.submittedPeriod}</span> is not open for
                  submission right now. Please choose a different assessment period.
                </p>
              )}
            </div>
            <div className="flex justify-end">
              <button
                data-testid="duplicate-submission-close-button"
                onClick={() => setBlockedInfo(null)}
                className="px-6 py-3 text-base font-semibold whitespace-nowrap rounded-lg bg-gray-100 text-gray-700 transition-colors duration-150 hover:bg-gray-200 active:bg-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400 focus-visible:ring-offset-2"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
