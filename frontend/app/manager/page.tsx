'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { getCurrentUser, logout, authenticatedFetch, User } from '@/lib/auth';
import SwitchContextLink from '@/components/SwitchContextLink';
import { HEALTH_DIMENSIONS } from '@/lib/data';
import { API_BASE_URL } from '@/lib/api/client';
import { getAssessmentPeriods } from '@/lib/api/health-checks';
import { formatScore } from '@/lib/format';
import { formatPeriodLabel, describePeriodOptions } from '@/lib/assessment-period';
import { currentHalfYear, dashboardPeriodOptions } from '@/lib/dashboard/team-lead-metrics';
import { scoreBandBadgeClass, scoreBandTextClass } from '@/lib/dashboard/score-band-style';
import {
  completedSubmissionCount,
  contributingHealthAverage,
  countOptedInTeams,
  dimensionTrendSeries,
  healthPercentage,
  ManagerSummaryTeam,
  orderedPostWorkshopResults,
  summaryActivityTeams,
  SummaryActivityScope,
  TrendPeriodScores,
} from '@/lib/dashboard/manager-summary';
import { buildManagerWorkbook, ManagerActionExport } from '@/lib/dashboard/manager-export';
import DimensionTrendCards from '@/components/dashboard/DimensionTrendCards';
import CompletedPodsPanel, { CompletedPodGroup } from '@/components/dashboard/CompletedPodsPanel';
import ManagerPeriodBars from '@/components/dashboard/ManagerPeriodBars';
import { LogOut, Users, ChevronDown, AlertCircle, Activity, LineChart as LineChartIcon, CheckCircle, Clock, ClipboardList, Download, LayoutGrid, ListTodo } from 'lucide-react';
import { RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import OnboardingModal from '@/components/OnboardingModal';
import BrandMark from '@/components/BrandMark';
import ManagerActionSummary from '@/components/ManagerActionSummary';
import { listPodActionItems, ActionItem } from '@/lib/api/action-items';
import { useManagerActionSummary } from '@/lib/useManagerActionSummary';
import PodActionBoard from '@/components/PodActionBoard';
import { downloadStyledWorkbook } from '@/lib/dashboard/styled-workbook';
import ComparisonTeamSelect from '@/components/dashboard/ComparisonTeamSelect';
import DocsLink from '@/components/DocsLink';

// Types matching backend API response
interface DimensionSummary {
  dimensionId: string;
  avgScore: number;
  responseCount: number;
}

interface TeamHealthSummary {
  teamId: string;
  teamName: string;
  overallHealth: number;
  submissionCount: number;
  dimensions: DimensionSummary[];
  postWorkshopStatus?: string;
  hasScore?: boolean;
  submittedAt?: string;
  // Current health-check opt-in. Null or omitted is not opted out.
  healthCheckEnabled?: boolean | null;
}

interface ManagerDashboardResponse {
  managerId: string;
  teams: TeamHealthSummary[];
  totalTeams: number;
  assessmentPeriod?: string;
}

interface RadarData {
  dimension: string;
  averageScore: number;
}

interface Subordinate {
  id: string;
  username: string;
  name: string;
  hierarchyLevelId: string;
  reportsTo?: string;
  teamIds: string[];
}

type TabView = 'teams' | 'hierarchy' | 'summary' | 'comparison' | 'radar' | 'trends' | 'actions';

function optInStatusLabel(enabled: boolean | null | undefined): string {
  if (enabled === true) return 'Opted in';
  if (enabled === false) return 'Opted out';
  return 'Opt-in unknown';
}

function optInChipClass(enabled: boolean | null | undefined): string {
  if (enabled === true) return 'bg-green-100 text-green-800';
  if (enabled === false) return 'bg-red-100 text-red-800';
  return 'bg-gray-100 text-gray-700';
}

function collectSupervisedNames(groups: ReadonlyArray<ReadonlyArray<{ teamId: string; teamName: string }>>): string[] {
  const byId = new Map<string, string>();
  for (const group of groups) {
    for (const team of group) {
      if (team.teamId && !byId.has(team.teamId)) byId.set(team.teamId, team.teamName);
    }
  }
  return [...byId.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
    .map(([, name]) => name);
}

const LEVEL_STYLES: Record<string, { border: string; icon: string; label: string }> = {
  'level-1': { border: 'border-purple-500', icon: 'text-purple-600', label: 'VP' },
  'level-2': { border: 'border-blue-500', icon: 'text-blue-600', label: 'Director' },
  'level-3': { border: 'border-teal-500', icon: 'text-teal-600', label: 'Manager' },
  'level-4': { border: 'border-green-500', icon: 'text-green-600', label: 'Team Lead' },
  'level-5': { border: 'border-gray-400', icon: 'text-gray-500', label: 'Team Member' },
};

function HierarchyNode({
  person,
  childrenByParent,
  teamsByIdMap,
  depth,
  supervisedTeamNames,
}: {
  person: { id: string; name: string; hierarchyLevelId: string; username: string; teamIds: string[] };
  childrenByParent: Map<string, Subordinate[]>;
  teamsByIdMap: Map<string, { teamName: string }>;
  depth: number;
  supervisedTeamNames?: string[];
}) {
  const style = LEVEL_STYLES[person.hierarchyLevelId] || LEVEL_STYLES['level-5'];
  const directReports = childrenByParent.get(person.id) || [];
  const seenMemberships = new Set<string>();
  const membershipNames: string[] = [];
  for (const teamId of person.teamIds || []) {
    const name = teamsByIdMap.get(teamId)?.teamName;
    if (!name || seenMemberships.has(teamId)) continue;
    seenMemberships.add(teamId);
    membershipNames.push(name);
  }

  return (
    <div data-testid={`org-node-${person.id}`} className={`border-l-4 ${style.border} pl-4 py-2`}>
      <div className="flex items-center gap-3">
        <Users className={`w-5 h-5 ${style.icon}`} />
        <div>
          <div className="font-semibold text-gray-900">
            {person.name}
            <span className={`ml-2 text-xs font-normal px-2 py-0.5 rounded-full bg-gray-100 ${style.icon}`}>
              {style.label}
            </span>
          </div>
          {supervisedTeamNames && supervisedTeamNames.length > 0 && (
            <div data-testid="supervised-teams" className="text-xs text-gray-500 mt-0.5">
              Supervised teams: {supervisedTeamNames.join(', ')}
            </div>
          )}
          {membershipNames.length > 0 && (
            <div data-testid="member-teams" className="text-xs text-gray-500 mt-0.5">
              {membershipNames.join(', ')}
            </div>
          )}
        </div>
      </div>

      {directReports.length > 0 && (
        <div className={`mt-3 ${depth < 4 ? 'ml-6' : 'ml-4'} space-y-2`}>
          {directReports.map((sub) => (
            <HierarchyNode
              key={sub.id}
              person={sub}
              childrenByParent={childrenByParent}
              teamsByIdMap={teamsByIdMap}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function ManagerPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [dashboardData, setDashboardData] = useState<ManagerDashboardResponse | null>(null);
  const [workshopData, setWorkshopData] = useState<ManagerDashboardResponse | null>(null);
  const [workshopLoading, setWorkshopLoading] = useState(true);
  const [workshopError, setWorkshopError] = useState<string | null>(null);
  const workshopRequest = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPeriod, setSelectedPeriod] = useState<string>('');
  const [summaryPeriod, setSummaryPeriod] = useState(() => currentHalfYear());
  const [summaryTeams, setSummaryTeams] = useState<ManagerSummaryTeam[] | null>(null);
  const [summaryTotalTeams, setSummaryTotalTeams] = useState(0);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const summaryRequest = useRef(0);
  const trendsRequest = useRef(0);
  const [assessmentPeriodOptions, setAssessmentPeriodOptions] = useState<string[]>([]);
  const [expandedTeam, setExpandedTeam] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabView>('teams');
  const [activityScope, setActivityScope] = useState<SummaryActivityScope>('all');
  const [selectedTeamsForComparison, setSelectedTeamsForComparison] = useState<string[]>([]);

  // Subordinate tree state
  const [subordinates, setSubordinates] = useState<Subordinate[]>([]);

  // Pre-group subordinates by parent and teams by ID for O(1) lookups in hierarchy tree
  // Labels for the period filter. Historical quarter labels fold into half-years, so "2026 Q1"
  // and "2026 Q2" would both read "H1 2026" while each still filters on its own raw period;
  // describePeriodOptions keeps them apart.
  const periodLabels = useMemo(() => describePeriodOptions(assessmentPeriodOptions), [assessmentPeriodOptions]);

  const childrenByParent = useMemo(() => {
    const map = new Map<string, Subordinate[]>();
    for (const sub of subordinates) {
      const parent = sub.reportsTo || '';
      if (!map.has(parent)) map.set(parent, []);
      map.get(parent)!.push(sub);
    }
    return map;
  }, [subordinates]);

  const teamsByIdMap = useMemo(() => {
    const map = new Map<string, { teamName: string }>();
    for (const team of dashboardData?.teams || []) map.set(team.teamId, { teamName: team.teamName });
    for (const team of workshopData?.teams || []) {
      if (!map.has(team.teamId)) map.set(team.teamId, { teamName: team.teamName });
    }
    for (const team of summaryTeams || []) {
      if (!map.has(team.teamId)) map.set(team.teamId, { teamName: team.teamName });
    }
    return map;
  }, [dashboardData?.teams, workshopData?.teams, summaryTeams]);

  const rootSupervisedTeamNames = useMemo(
    () => collectSupervisedNames([
      dashboardData?.teams || [],
      workshopData?.teams || [],
      summaryTeams || [],
    ]),
    [dashboardData?.teams, workshopData?.teams, summaryTeams],
  );

  // Radar and Trends data states
  const [radarData, setRadarData] = useState<RadarData[]>([]);
  const [completedPeriods, setCompletedPeriods] = useState<CompletedPodGroup[]>([]);
  const [radarDuplicates, setRadarDuplicates] = useState<{ teamId: string; teamName: string; period: string; sessionCount: number }[]>([]);
  const [radarError, setRadarError] = useState<string | null>(null);
  const radarRequest = useRef(0);
  const [trendPeriods, setTrendPeriods] = useState<TrendPeriodScores[]>([]);
  const [radarLoading, setRadarLoading] = useState(false);
  const [trendsLoading, setTrendsLoading] = useState(false);
  const [brandingName, setBrandingName] = useState<string>('');
  const [brandingLogo, setBrandingLogo] = useState<string | null>(null);
  const [trendsView, setTrendsView] = useState<'overview' | 'dimensions'>('dimensions');
  const [selectedTrendTeam, setSelectedTrendTeam] = useState<string>(''); // '' = no team selected
  const [showOnboarding, setShowOnboarding] = useState(false);
  const {
    summary: actionSummary,
    loading: actionSummaryLoading,
    error: actionSummaryError,
  } = useManagerActionSummary(user?.id, activeTab === 'actions');
  const [selectedPodTeam, setSelectedPodTeam] = useState<{ id: string; name: string } | null>(null);
  const [podItems, setPodItems] = useState<ActionItem[]>([]);
  const [podLoading, setPodLoading] = useState(false);
  const [podError, setPodError] = useState<string | null>(null);

  // Team id of the most recent pod click; a slower earlier response is ignored.
  const latestPodRequest = useRef<string | null>(null);

  const openPod = async (teamId: string, teamName: string) => {
    if (!user) return;
    latestPodRequest.current = teamId;
    setSelectedPodTeam({ id: teamId, name: teamName });
    setPodLoading(true);
    setPodError(null);
    try {
      const items = await listPodActionItems((user as any).id, teamId);
      if (latestPodRequest.current !== teamId) return;
      setPodItems(items);
    } catch {
      if (latestPodRequest.current !== teamId) return;
      setPodError('Failed to load action items for this pod');
    } finally {
      if (latestPodRequest.current === teamId) setPodLoading(false);
    }
  };

  useEffect(() => {
    const currentUser = getCurrentUser();
    if (!currentUser) {
      router.push('/login');
    } else {
      setUser(currentUser);
      fetchDashboardData(currentUser.id, '');
      fetchSubordinates(currentUser.id);
      if (!localStorage.getItem(`onboarding_complete:${currentUser.id}`)) {
        setShowOnboarding(true);
      }
    }

    // Fetch branding from public config endpoint
    fetch(`${API_BASE_URL}/api/v1/config`)
      .then(res => res.json())
      .then(data => {
        if (data.companyName) setBrandingName(data.companyName);
        if (data.logoURL) setBrandingLogo(data.logoURL);
      })
      .catch(() => {});
  }, [router]);

  // Fetch assessment period options from database
  useEffect(() => {
    getAssessmentPeriods()
      .then(setAssessmentPeriodOptions)
      .catch((err) => console.error('Failed to fetch assessment periods:', err));
  }, []);

  const fetchDashboardData = async (managerId: string, assessmentPeriod: string) => {
    setLoading(true);
    setError(null);

    try {
      const url = assessmentPeriod
        ? `/api/v1/managers/${managerId}/teams/health?assessmentPeriod=${encodeURIComponent(assessmentPeriod)}`
        : `/api/v1/managers/${managerId}/teams/health`;

      const response = await authenticatedFetch(url);

      if (!response.ok) {
        throw new Error(`Failed to fetch dashboard data: ${response.statusText}`);
      }

      const data: ManagerDashboardResponse = await response.json();
      setDashboardData(data);
    } catch (err) {
      setError('Unable to load team health data. Please refresh the page.');
      console.error('Error fetching dashboard data:', err);
    } finally {
      setLoading(false);
    }
  };

  const mapSummaryTeam = (team: TeamHealthSummary): ManagerSummaryTeam => ({
    teamId: team.teamId,
    teamName: team.teamName,
    submissionCount: team.submissionCount,
    overallHealth: team.hasScore ? team.overallHealth : null,
    hasScore: Boolean(team.hasScore),
    submittedAt: team.submittedAt ?? null,
    dimensions: team.dimensions || [],
    healthCheckEnabled: typeof team.healthCheckEnabled === 'boolean' ? team.healthCheckEnabled : null,
  });

  const fetchWorkshopData = async (managerId: string, assessmentPeriod: string) => {
    const requestId = ++workshopRequest.current;
    setWorkshopLoading(true);
    setWorkshopError(null);
    try {
      const response = await authenticatedFetch(
        `/api/v1/managers/${managerId}/teams/health?assessmentPeriod=${encodeURIComponent(assessmentPeriod)}&surveyScope=post_workshop`,
      );
      if (requestId !== workshopRequest.current) return;
      if (!response.ok) throw new Error(`Failed to fetch post-workshop results: ${response.status}`);
      const data: ManagerDashboardResponse = await response.json();
      if (!data || !Array.isArray(data.teams)) throw new Error('Post-workshop response is incomplete');
      setWorkshopData(data);
    } catch (err) {
      if (requestId !== workshopRequest.current) return;
      console.error('Error fetching post-workshop results:', err);
      setWorkshopError('Unable to load post-workshop results. Please refresh the page.');
      setWorkshopData(null);
    } finally {
      if (requestId === workshopRequest.current) setWorkshopLoading(false);
    }
  };

  const fetchSummary = async (managerId: string, period: string) => {
    const requestId = ++summaryRequest.current;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const response = await authenticatedFetch(
        `/api/v1/managers/${managerId}/teams/health?assessmentPeriod=${encodeURIComponent(period)}&surveyScope=post_workshop`,
      );
      if (requestId !== summaryRequest.current) return;
      if (!response.ok) throw new Error(`Failed to fetch summary: ${response.status}`);
      const data: ManagerDashboardResponse = await response.json();
      if (!data || !Array.isArray(data.teams)) throw new Error('Summary response is incomplete');
      setSummaryTeams(data.teams.map(mapSummaryTeam));
      setSummaryTotalTeams(typeof data.totalTeams === 'number' ? data.totalTeams : data.teams.length);
    } catch (err) {
      if (requestId !== summaryRequest.current) return;
      console.error('Error fetching summary:', err);
      setSummaryError('Unable to load summary data. Please refresh the page.');
      setSummaryTeams(null);
    } finally {
      if (requestId === summaryRequest.current) setSummaryLoading(false);
    }
  };

  const fetchSubordinates = async (managerId: string) => {
    try {
      const response = await authenticatedFetch(`/api/v1/managers/${managerId}/subordinates`);
      if (response.ok) {
        const data = await response.json();
        setSubordinates(data.subordinates || []);
      }
    } catch (err) {
      console.error('Error fetching subordinates:', err);
    }
  };

  const fetchRadarData = async (managerId: string, assessmentPeriod: string) => {
    const requestId = ++radarRequest.current;
    setRadarLoading(true);
    setRadarError(null);
    try {
      const response = await authenticatedFetch(
        `/api/v1/managers/${managerId}/dashboard/radar?assessmentPeriod=${encodeURIComponent(assessmentPeriod)}&surveyScope=post_workshop`,
      );
      if (requestId !== radarRequest.current) return;
      if (!response.ok) throw new Error(`Failed to fetch radar: ${response.status}`);
      const data = await response.json();
      if (!data || !Array.isArray(data.dimensions) || !Array.isArray(data.completedPeriods)) {
        throw new Error('Radar response is incomplete');
      }
      setRadarData(data.dimensions.map((dimension: DimensionSummary) => {
        const info = HEALTH_DIMENSIONS.find((item) => item.id === dimension.dimensionId);
        return {
          dimension: info?.name || dimension.dimensionId,
          averageScore: dimension.avgScore,
        };
      }));
      setCompletedPeriods(data.completedPeriods);
      setRadarDuplicates(Array.isArray(data.duplicateWorkshops) ? data.duplicateWorkshops : []);
    } catch (error) {
      if (requestId !== radarRequest.current) return;
      console.error('Error fetching radar data:', error);
      setRadarError('Unable to load the post-workshop radar. Please refresh the page.');
      setRadarData([]);
      setCompletedPeriods([]);
      setRadarDuplicates([]);
    } finally {
      if (requestId === radarRequest.current) setRadarLoading(false);
    }
  };

  const fetchTeamTrends = async (teamId: string) => {
    const requestId = ++trendsRequest.current;
    setTrendsLoading(true);
    setTrendPeriods([]);
    try {
      const response = await authenticatedFetch(
        `${API_BASE_URL}/api/v1/teams/${teamId}/dashboard/trends?surveyType=post_workshop`,
      );
      if (requestId !== trendsRequest.current) return;
      if (!response.ok) throw new Error(`Failed to fetch trends: ${response.status}`);
      const data = await response.json();
      if (!data || !Array.isArray(data.periods) || !Array.isArray(data.dimensions)) {
        throw new Error('Trend response is incomplete');
      }
      const periods: TrendPeriodScores[] = data.periods.map((period: string, index: number) => {
        const scores: Record<string, number | null> = {};
        for (const dimension of data.dimensions) {
          const value = dimension.scores?.[index];
          scores[dimension.dimensionId] = typeof value === 'number' && value >= 1 ? value : null;
        }
        return { period, scores };
      });
      setTrendPeriods(periods);
    } catch (err) {
      if (requestId !== trendsRequest.current) return;
      console.error('Error fetching trends data:', err);
      setTrendPeriods([]);
    } finally {
      if (requestId === trendsRequest.current) setTrendsLoading(false);
    }
  };

  useEffect(() => {
    if (user) fetchSummary(user.id, summaryPeriod);
  }, [user, summaryPeriod]);

  // Post Workshop Survey Results follows the shared period selector, including All periods.
  // A slower response for an earlier period cannot replace the later one.
  useEffect(() => {
    if (user) fetchWorkshopData(user.id, selectedPeriod);
  }, [user, selectedPeriod]);

  // Fetch radar/trends data when tab or team filter changes.
  // Trends ignores the Summary period and the global period selector.
  useEffect(() => {
    if (user && activeTab === 'radar') {
      fetchRadarData(user.id, selectedPeriod);
    }
  }, [user, activeTab, selectedPeriod]);

  const dimensionTrends = useMemo(() => dimensionTrendSeries(trendPeriods), [trendPeriods]);

  useEffect(() => {
    if (!dashboardData || !selectedTrendTeam) return;
    if (!dashboardData.teams.some((team) => team.teamId === selectedTrendTeam)) {
      setSelectedTrendTeam('');
      setTrendPeriods([]);
    }
  }, [dashboardData, selectedTrendTeam]);

  useEffect(() => {
    if (!user || activeTab !== 'trends') return;
    if (!selectedTrendTeam) {
      setTrendPeriods([]);
      setTrendsLoading(false);
      return;
    }
    if (dashboardData && !dashboardData.teams.some((team) => team.teamId === selectedTrendTeam)) {
      return;
    }
    fetchTeamTrends(selectedTrendTeam);
  }, [user, activeTab, selectedTrendTeam, dashboardData]);

  const handlePeriodChange = (period: string) => {
    setWorkshopLoading(true);
    setSelectedPeriod(period);
    if (user) {
      fetchDashboardData(user.id, period);
      if (activeTab === 'radar') {
        fetchRadarData(user.id, period);
      }
    }
  };

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  const getHealthColor = (score: number) => scoreBandBadgeClass(score);

  const formatHealthScore = (score: number) => {
    return formatScore(score);
  };

  const handleExportToExcel = async () => {
    if (!user) return;
    const period = summaryPeriod;
    const managerId = user.id;
    setExportError(null);
    try {
      const response = await authenticatedFetch(
        `/api/v1/managers/${managerId}/teams/health?assessmentPeriod=${encodeURIComponent(period)}&surveyScope=post_workshop`,
      );
      if (!response.ok) throw new Error(`Failed to load export data (${response.status})`);
      const data: ManagerDashboardResponse = await response.json();
      if (!data || !Array.isArray(data.teams)) throw new Error('Export response is incomplete');
      const teams = data.teams.map(mapSummaryTeam);
      const { listActionItems } = await import('@/lib/api/action-items');
      const actionGroups = await Promise.all(teams.map(async (team) => {
        const items = await listActionItems(team.teamId).catch(() => []);
        return items.map((item): ManagerActionExport => ({ ...item, teamName: team.teamName }));
      }));
      const workbook = buildManagerWorkbook(teams, period, actionGroups.flat());
      const periodLabel = formatPeriodLabel(period).replace(/\s+/g, '-').toLowerCase();
      downloadStyledWorkbook(workbook, `health-check-manager-${periodLabel}.xlsx`);
    } catch (err) {
      console.error('Export failed:', err);
      setExportError('Export failed before the workbook was created. Nothing was downloaded.');
    }
  };

  if (!user) return null;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white shadow-sm border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-start">
            <div className="min-w-0">
              <BrandMark logoUrl={brandingLogo} companyName={brandingName} size="header" className="mb-2" />
              <h1 className="text-2xl font-bold text-gray-900">Manager Dashboard</h1>
              <p className="text-gray-500 mt-1">Team Health Overview</p>
            </div>

            <div className="flex items-center gap-4 flex-wrap">
              <div className="text-right">
                <p className="text-sm font-semibold text-gray-900">{user.name}</p>
                <p className="text-xs text-gray-500">Manager</p>
              </div>

              {user.canTakeSurvey && (
                <button
                  onClick={() => router.push('/survey')}
                  data-testid="take-survey-button"
                  className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors"
                >
                  <ClipboardList className="w-4 h-4" />
                  Take Survey
                </button>
              )}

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
        {/* Export stays with the page title. The period selector lives in the score-band row. */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold text-gray-900">Team Health Overview</h2>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {dashboardData && dashboardData.teams.length > 0 && (
              <button
                data-testid="export-excel-btn"
                onClick={handleExportToExcel}
                className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors text-sm font-medium"
              >
                <Download className="w-4 h-4" />
                Export to Excel
              </button>
            )}
            {exportError && <p data-testid="export-error" className="text-sm text-red-700">{exportError}</p>}
          </div>
        </div>

        {/* Score bands stay on every tab. The period selector shares that row and is omitted where the tab ignores it. */}
        <div data-testid="score-band-legend" className="mb-6 flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs font-medium">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <span className="text-gray-500 font-semibold">Score bands:</span>
            <span className="px-2.5 py-1 rounded-full bg-emerald-200 text-emerald-800">2.7 – 3.0 Excellent</span>
            <span className="px-2.5 py-1 rounded-full bg-green-100 text-green-800">2.3 – 2.6 Good</span>
            <span className="px-2.5 py-1 rounded-full bg-yellow-100 text-yellow-800">1.7 – 2.2 Fair</span>
            <span className="px-2.5 py-1 rounded-full bg-red-100 text-red-800">1.0 – 1.6 Poor</span>
          </div>
          {(activeTab === 'teams' || activeTab === 'radar' || activeTab === 'comparison') && (
            <div className="ml-auto flex max-w-full flex-wrap items-center gap-2 text-sm">
              <label htmlFor="period-filter" className="text-sm text-gray-600">
                Assessment Period:
              </label>
              <select
                id="period-filter"
                data-testid="period-filter"
                value={selectedPeriod}
                onChange={(e) => handlePeriodChange(e.target.value)}
                className="max-w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent text-gray-900 bg-white"
              >
                <option value="">All Periods</option>
                {assessmentPeriodOptions.map((period) => (
                  <option key={period} value={period}>{periodLabels[period] ?? formatPeriodLabel(period)}</option>
                ))}
              </select>
            </div>
          )}
          {activeTab === 'summary' && (
            <div className="ml-auto flex max-w-full flex-wrap items-center gap-2 text-sm">
              <label htmlFor="summary-period-filter" className="text-sm text-gray-600">
                Assessment Period:
              </label>
              <select
                id="summary-period-filter"
                data-testid="summary-period-filter"
                value={summaryPeriod}
                onChange={(e) => setSummaryPeriod(e.target.value)}
                className="max-w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent text-gray-900 bg-white"
              >
                {dashboardPeriodOptions(assessmentPeriodOptions).map((period) => (
                  <option key={period} value={period}>{periodLabels[period] ?? formatPeriodLabel(period)}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Tab Navigation */}
        <div className="mb-6 border-b border-gray-200">
          <nav className="-mb-px flex space-x-8 overflow-x-auto">
            <button
              onClick={() => setActiveTab('teams')}
              className={`py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap ${
                activeTab === 'teams'
                  ? 'border-indigo-500 text-indigo-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              Post Workshop Survey Results
            </button>
            <button
              data-testid="radar-tab"
              onClick={() => setActiveTab('radar')}
              className={`py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap flex items-center gap-2 ${
                activeTab === 'radar'
                  ? 'border-indigo-500 text-indigo-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              <Activity className="w-4 h-4" />
              Radar
            </button>
            <button
              data-testid="trends-tab"
              onClick={() => setActiveTab('trends')}
              className={`py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap flex items-center gap-2 ${
                activeTab === 'trends'
                  ? 'border-indigo-500 text-indigo-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              <LineChartIcon className="w-4 h-4" />
              Trends
            </button>
            <button
              data-testid="hierarchy-tab"
              onClick={() => setActiveTab('hierarchy')}
              className={`py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap ${
                activeTab === 'hierarchy'
                  ? 'border-indigo-500 text-indigo-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              Hierarchy View
            </button>
            <button
              data-testid="summary-tab"
              onClick={() => setActiveTab('summary')}
              className={`py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap ${
                activeTab === 'summary'
                  ? 'border-indigo-500 text-indigo-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              Summary View
            </button>
            <button
              data-testid="comparison-tab"
              onClick={() => setActiveTab('comparison')}
              className={`py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap ${
                activeTab === 'comparison'
                  ? 'border-indigo-500 text-indigo-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              Comparison
            </button>
            <button
              data-testid="manager-actions-tab"
              onClick={() => setActiveTab('actions')}
              className={`py-4 px-1 border-b-2 font-medium text-sm transition-colors whitespace-nowrap flex items-center gap-2 ${
                activeTab === 'actions'
                  ? 'border-indigo-500 text-indigo-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
              }`}
            >
              <ListTodo className="w-4 h-4" />
              Actions
            </button>
          </nav>
        </div>

        {/* Loading State */}
        {loading && (
          <div className="bg-white rounded-xl shadow-sm border p-12 text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600 mx-auto mb-4"></div>
            <p className="text-gray-600">Loading team health data...</p>
          </div>
        )}

        {/* Error State */}
        {error && !loading && (
          <div className="bg-red-50 border border-red-300 rounded-xl p-6 flex items-center gap-4">
            <AlertCircle className="w-8 h-8 text-red-600" />
            <div>
              <h3 className="font-semibold text-red-900">Error Loading Dashboard</h3>
              <p className="text-red-700">{error}</p>
            </div>
          </div>
        )}

        {/* Empty State */}
        {!loading && !error && dashboardData && dashboardData.teams.length === 0 && activeTab !== 'radar' && activeTab !== 'trends' && (
          <div className="bg-white rounded-xl shadow-sm border p-12 text-center">
            <Users className="w-16 h-16 text-gray-400 mx-auto mb-4" />
            <h3 className="text-xl font-semibold text-gray-900 mb-2">No teams found</h3>
            <p className="text-gray-600">
              {selectedPeriod
                ? `No teams have submitted health checks for ${selectedPeriod}`
                : 'You are not currently supervising any teams'}
            </p>
          </div>
        )}

        {/* Radar Tab */}
        {!loading && !error && activeTab === 'radar' && (
          <div className="bg-white rounded-xl shadow-sm border p-6">
            <h3 className="text-xl font-semibold text-gray-900">Aggregated Health Overview</h3>
            <p className="mt-1 mb-6 text-sm text-gray-500">Completed post-workshop surveys only</p>
            {radarLoading ? (
              <div className="flex justify-center items-center py-12" data-testid="radar-loading">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
              </div>
            ) : radarError ? (
              <div data-testid="radar-error" className="flex items-center gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                {radarError}
              </div>
            ) : (
              <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
                <div>
                  {radarData.length > 0 ? (
                    <div data-testid="vp-radar-chart" className="h-[420px] min-w-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <RadarChart data={radarData}>
                          <PolarGrid />
                          <PolarAngleAxis dataKey="dimension" tick={{ fontSize: 12 }} />
                          <Radar
                            name="Post-workshop dimension averages"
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
                    <p data-testid="radar-empty" className="text-gray-500 text-center py-12">No completed post-workshop results are available for the selected period yet.</p>
                  )}
                  {radarDuplicates.length > 0 && (
                    <p data-testid="radar-duplicate-warning" className="mt-3 text-xs text-amber-700">
                      {radarDuplicates.length} pod {radarDuplicates.length === 1 ? 'period has' : 'periods have'} more than one completed post-workshop session. Each pod is still counted once.
                    </p>
                  )}
                </div>
                <CompletedPodsPanel groups={completedPeriods} />
              </div>
            )}
          </div>
        )}

        {/* Trends Tab */}
        {!loading && !error && activeTab === 'trends' && (
          <div className="bg-white rounded-xl shadow-sm border p-6">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h3 className="text-xl font-semibold text-gray-900">Health Trends Over Time</h3>
                {trendsView === 'dimensions' && selectedTrendTeam !== '' && dimensionTrends.length > 0 && (
                  <p className="text-xs text-gray-400 mt-0.5">
                    One card per dimension — score vs. time
                  </p>
                )}
                {trendsView === 'overview' && (
                  <p className="text-xs text-gray-400 mt-0.5">
                    Completed post-workshop scores for the selected team, latest four evaluated periods
                  </p>
                )}
              </div>
              {selectedTrendTeam !== '' && !trendsLoading && (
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
              )}
            </div>

            {/* Team filter pills. Trends is one authorized team; there is no all-teams aggregate. */}
            {dashboardData && dashboardData.teams.length > 0 && (
              <div className="mb-5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-medium text-gray-500 mr-1">Filter by team:</span>
                  {dashboardData.teams.map((team) => (
                    <button
                      key={team.teamId}
                      onClick={() => setSelectedTrendTeam(team.teamId)}
                      className={`px-3 py-1 rounded-full text-xs font-medium transition-colors border ${
                        selectedTrendTeam === team.teamId
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-gray-600 border-gray-300 hover:border-indigo-400 hover:text-indigo-600'
                      }`}
                    >
                      {team.teamName}
                    </button>
                  ))}
                </div>
                {selectedTrendTeam !== '' && (
                  <p className="text-xs text-indigo-500 mt-2 flex items-center gap-1">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-indigo-500"></span>
                    Showing trends for <strong>{dashboardData.teams.find(t => t.teamId === selectedTrendTeam)?.teamName}</strong> only
                  </p>
                )}
              </div>
            )}

            {dashboardData && dashboardData.teams.length === 0 ? (
              <p className="text-gray-500 text-center py-12">No teams are available for trends</p>
            ) : selectedTrendTeam === '' || !dashboardData?.teams.some((team) => team.teamId === selectedTrendTeam) ? (
              <p className="text-gray-500 text-center py-12">Select a team to see its post-workshop periods</p>
            ) : trendsLoading ? (
              <div className="flex justify-center items-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
              </div>
            ) : (
              <div data-testid="vp-trends-chart">
                {trendsView === 'overview' ? (
                  <ManagerPeriodBars key={selectedTrendTeam} periods={trendPeriods} />
                ) : (
                  <DimensionTrendCards key={selectedTrendTeam} cards={dimensionTrends} />
                )}
              </div>
            )}
          </div>
        )}

        {/* Post Workshop Survey Results Tab */}
        {!loading && !error && activeTab === 'teams' && workshopLoading && (
          <div className="bg-white rounded-xl shadow-sm border p-12 text-center" data-testid="workshop-loading">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600 mx-auto mb-4"></div>
            <p className="text-gray-600">Loading post-workshop results...</p>
          </div>
        )}
        {!loading && !error && activeTab === 'teams' && !workshopLoading && workshopError && (
          <div className="bg-red-50 border border-red-300 rounded-xl p-6 flex items-center gap-4" data-testid="workshop-error">
            <AlertCircle className="w-8 h-8 text-red-600" />
            <p className="text-red-700">{workshopError}</p>
          </div>
        )}
        {!loading && !error && workshopData && workshopData.teams.length > 0 && activeTab === 'teams' && !workshopLoading && !workshopError && (
          <div className="space-y-4">
            {orderedPostWorkshopResults(workshopData.teams).map((team) => (
              <div
                key={team.teamId}
                data-testid="team-health-card"
                className="bg-white rounded-xl shadow-sm border p-6 hover:shadow-md transition-shadow"
              >
                <div className="flex justify-between items-start mb-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <h3
                        data-testid="team-name"
                        className="text-xl font-semibold text-gray-900"
                      >
                        {team.teamName}
                      </h3>
                      {team.postWorkshopStatus === 'submitted' ? (
                        <span
                          data-testid="workshop-status-badge"
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800"
                        >
                          <CheckCircle className="w-3 h-3" />
                          Workshop Complete
                        </span>
                      ) : team.postWorkshopStatus === 'pending' ? (
                        <span
                          data-testid="workshop-status-badge"
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800"
                        >
                          <Clock className="w-3 h-3" />
                          Pending Workshop
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-4 text-sm text-gray-600">
                      <span data-testid="submission-count">
                        <strong>{team.submissionCount}</strong>{' '}
                        {team.submissionCount === 1 ? 'submission' : 'submissions'}
                      </span>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-sm text-gray-600 mb-1">Overall Health</div>
                    {team.hasScore ? (
                      <>
                        <div
                          data-testid="team-health-score"
                          className={`text-3xl font-bold px-4 py-2 rounded-lg border-2 ${getHealthColor(
                            team.overallHealth
                          )}`}
                        >
                          {formatHealthScore(team.overallHealth)}
                        </div>
                        <div className="text-xs text-gray-500 mt-1">
                          {((team.overallHealth / 3) * 100).toFixed(0)}% health
                        </div>
                      </>
                    ) : (
                      <div data-testid="team-health-score" className="text-3xl font-bold text-gray-400">
                        N/A
                      </div>
                    )}
                  </div>
                </div>

                {/* Dimension Breakdown */}
                {team.dimensions.length > 0 && (
                  <div className="mt-4 pt-4 border-t">
                    <button
                      data-testid="view-details-button"
                      onClick={() =>
                        setExpandedTeam(expandedTeam === team.teamId ? null : team.teamId)
                      }
                      className="flex items-center gap-2 text-sm text-indigo-600 hover:text-indigo-800 font-medium"
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform ${
                          expandedTeam === team.teamId ? 'rotate-180' : ''
                        }`}
                      />
                      {expandedTeam === team.teamId ? 'Hide' : 'View'} Dimension Details (
                      {team.dimensions.length})
                    </button>

                    {expandedTeam === team.teamId && (
                      <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {team.dimensions.map((dimension) => (
                          <div
                            key={dimension.dimensionId}
                            className="bg-gray-50 rounded-lg p-3 border"
                          >
                            <div className="flex justify-between items-center mb-1">
                              <h4 className="font-medium text-gray-900 capitalize text-sm">
                                {dimension.dimensionId === 'value'
                                  ? 'Delivering Value'
                                  : dimension.dimensionId}
                              </h4>
                              <span
                                className={`text-lg font-bold px-2 py-1 rounded ${getHealthColor(
                                  dimension.avgScore
                                )}`}
                              >
                                {formatHealthScore(dimension.avgScore)}
                              </span>
                            </div>
                            <div className="text-xs text-gray-500">
                              {dimension.responseCount}{' '}
                              {dimension.responseCount === 1 ? 'response' : 'responses'}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* No Dimensions State */}
                {team.dimensions.length === 0 && (
                  <div className="mt-4 pt-4 border-t">
                    <p className="text-sm text-gray-500 italic">No dimension data available</p>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Summary Stats (only show on team cards tab) */}
        {!loading && !error && workshopData && workshopData.teams.length > 0 && activeTab === 'teams' && !workshopLoading && !workshopError && (
          <div className="mt-8 bg-indigo-50 border border-indigo-200 rounded-xl p-6" data-testid="workshop-summary">
            <h3 className="font-semibold text-indigo-900 mb-3">Summary</h3>
            {(() => {
              const teams = workshopData.teams.map(mapSummaryTeam);
              const average = contributingHealthAverage(teams);
              const submissions = completedSubmissionCount(teams);
              return (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                  <div>
                    <span className="text-indigo-700 font-medium">Total Teams:</span>{' '}
                    <span data-testid="workshop-total-teams" className="text-indigo-900 font-bold">{workshopData.totalTeams}</span>
                  </div>
                  <div>
                    <span className="text-indigo-700 font-medium">Total Submissions:</span>{' '}
                    <span data-testid="workshop-total-submissions" className="text-indigo-900 font-bold">{submissions}</span>
                  </div>
                  <div>
                    <span className="text-indigo-700 font-medium">Average Health:</span>{' '}
                    <span data-testid="workshop-average-health" className="text-indigo-900 font-bold">
                      {average == null ? 'N/A' : formatHealthScore(average)}
                    </span>
                  </div>
                </div>
              );
            })()}
            <div className="mt-3 pt-3 border-t border-indigo-200">
              <span className="text-indigo-700 font-medium">Filtered by:</span>{' '}
              <span data-testid="workshop-period-label" className="text-indigo-900 font-bold">
                {workshopData.assessmentPeriod ? formatPeriodLabel(workshopData.assessmentPeriod) : 'All periods'}
              </span>
            </div>
          </div>
        )}

        {/* Hierarchy View */}
        {!loading && !error && activeTab === 'hierarchy' && (
          <div data-testid="hierarchy-tree" className="bg-white rounded-xl shadow-sm border p-6">
            <h3 className="text-xl font-semibold text-gray-900 mb-6">Organization Hierarchy</h3>

            {subordinates.length > 0 || user ? (
              <div className="space-y-4">
                {/* Current user as root */}
                {user && (
                  <HierarchyNode
                    person={{ id: user.id, name: user.name, hierarchyLevelId: user.hierarchyLevelId || user.hierarchyLevel || 'level-3', username: user.username, teamIds: user.teamIds || [] }}
                    childrenByParent={childrenByParent}
                    teamsByIdMap={teamsByIdMap}
                    supervisedTeamNames={rootSupervisedTeamNames}
                    depth={0}
                  />
                )}
              </div>
            ) : (
              <div className="text-center py-8 text-gray-500">
                <p>No organizational structure to display</p>
              </div>
            )}
          </div>
        )}

        {/* Summary View Tab */}
        {!loading && !error && activeTab === 'summary' && (
          <div className="space-y-6">
            {summaryLoading ? (
              <div className="flex justify-center items-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
              </div>
            ) : summaryError ? (
              <div className="flex items-center gap-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                {summaryError}
              </div>
            ) : summaryTeams && (
              <>
                <div className="bg-white rounded-xl shadow-sm border p-6">
                  <h3 className="text-xl font-semibold text-gray-900 mb-4">Overall Health Metrics</h3>
                  {(() => {
                    const average = contributingHealthAverage(summaryTeams);
                    const percentage = healthPercentage(average);
                    const submissions = completedSubmissionCount(summaryTeams);
                    const activeTeamCount = countOptedInTeams(summaryTeams);
                    return (
                      <div data-testid="overall-health-metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-6">
                        <div data-testid="overall-health-score" className="text-center p-6 min-w-0 bg-gradient-to-br from-indigo-50 to-indigo-100 rounded-lg">
                          <div className="text-sm text-indigo-700 font-medium mb-2">Overall Health Score</div>
                          <div className={`text-5xl font-bold mb-2 ${average == null ? 'text-gray-400' : scoreBandTextClass(average)}`}>
                            {average == null ? 'N/A' : formatHealthScore(average)}
                          </div>
                          <div className="text-sm text-indigo-600">
                            {percentage == null ? 'No post-workshop data for this period' : `${percentage.toFixed(0)}% health`}
                          </div>
                        </div>
                        <button
                          type="button"
                          data-testid="total-teams"
                          aria-pressed={activityScope === 'all'}
                          onClick={() => setActivityScope('all')}
                          className={`text-center p-6 min-w-0 w-full bg-gradient-to-br from-blue-50 to-blue-100 rounded-lg cursor-pointer transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${
                            activityScope === 'all' ? 'ring-2 ring-blue-500' : ''
                          }`}
                        >
                          <div className="text-sm text-blue-700 font-medium mb-2">Total Teams</div>
                          <div data-testid="total-teams-count" className="text-5xl font-bold text-blue-600 mb-2">{summaryTotalTeams}</div>
                          <span className="sr-only">Show scores for all teams</span>
                        </button>
                        <button
                          type="button"
                          data-testid="active-teams"
                          aria-pressed={activityScope === 'optedIn'}
                          onClick={() => setActivityScope('optedIn')}
                          className={`text-center p-6 min-w-0 w-full bg-gradient-to-br from-blue-50 to-blue-100 rounded-lg cursor-pointer transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${
                            activityScope === 'optedIn' ? 'ring-2 ring-blue-500' : ''
                          }`}
                        >
                          <div className="text-sm text-blue-700 font-medium mb-2">Active Teams</div>
                          <div data-testid="active-teams-count" className="text-5xl font-bold text-blue-600 mb-2">
                            {activeTeamCount === null ? 'N/A' : activeTeamCount}
                          </div>
                          <div className="text-sm text-blue-600">Click to view scores for opted-in teams</div>
                        </button>
                        <div data-testid="total-submissions" className="text-center p-6 min-w-0 bg-gradient-to-br from-purple-50 to-purple-100 rounded-lg">
                          <div className="text-sm text-purple-700 font-medium mb-2">Total Submissions</div>
                          <div className="text-5xl font-bold text-purple-600 mb-2">{submissions}</div>
                          <div className="text-sm text-purple-600">Completed post-workshop submissions</div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
                <div data-testid="recent-activity" aria-label="Recent post-workshop activity" className="bg-white rounded-xl shadow-sm border p-6">
                  {(() => {
                    const activityRows = summaryActivityTeams(summaryTeams, activityScope);
                    if (activityRows === null) {
                      return (
                        <div data-testid="opt-in-unavailable" className="text-center py-8 text-gray-600">
                          <p>Health check opt-in status is unavailable, so opted-in teams cannot be listed.</p>
                        </div>
                      );
                    }
                    if (activityRows.length === 0) {
                      return (
                        <div className="text-center py-8 text-gray-500">
                          <p data-testid={activityScope === 'optedIn' ? 'opted-in-empty' : undefined}>
                            {activityScope === 'optedIn'
                              ? 'No teams are opted in'
                              : 'No completed post-workshop evaluations for this period'}
                          </p>
                        </div>
                      );
                    }
                    return (
                      <div
                        tabIndex={0}
                        role="region"
                        aria-label="Recent post-workshop activity"
                        data-testid="activity-list"
                        className="max-h-80 space-y-3 overflow-y-scroll overscroll-contain pr-1 [scrollbar-gutter:stable] [scrollbar-width:thin] [scrollbar-color:#64748b_#e2e8f0] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-slate-200 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-500"
                      >
                        {activityRows.map((team) => (
                          <div key={team.teamId} data-testid="activity-row" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 p-3 bg-gray-50 rounded-lg border">
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <Users className="w-5 h-5 shrink-0 text-gray-600" />
                              <div className="min-w-0">
                                <div className="font-medium text-gray-900 break-words">{team.teamName}</div>
                              </div>
                            </div>
                            <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
                              <span
                                data-testid="activity-opt-in"
                                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${optInChipClass(team.healthCheckEnabled)}`}
                              >
                                {optInStatusLabel(team.healthCheckEnabled)}
                              </span>
                              {team.hasScore && team.overallHealth != null ? (
                                <div className={`px-4 py-2 rounded-lg font-bold ${getHealthColor(team.overallHealth)}`} data-testid="activity-score">
                                  {formatHealthScore(team.overallHealth)}
                                </div>
                              ) : (
                                <div className="text-right" data-testid="activity-score">
                                  <div className="px-4 py-2 rounded-lg font-bold bg-gray-100 text-gray-500">N/A</div>
                                  <div className="text-xs text-gray-500 mt-1">No data</div>
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              </>
            )}
          </div>
        )}

        {/* Comparison Tab */}
        {!loading && !error && activeTab === 'comparison' && dashboardData && (
          <div className="bg-white rounded-xl shadow-sm border p-6">
            <h3 className="text-xl font-semibold text-gray-900 mb-4">Select teams to compare</h3>
            <div className="mb-6">
              <ComparisonTeamSelect
                teams={dashboardData.teams}
                selectedIds={selectedTeamsForComparison}
                onChange={setSelectedTeamsForComparison}
              />
            </div>

            {/* Comparison Table */}
            {selectedTeamsForComparison.length > 0 ? (
              <div data-testid="comparison-table" className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        Metric
                      </th>
                      {selectedTeamsForComparison.map((teamId) => {
                        const team = dashboardData.teams.find((t) => t.teamId === teamId);
                        return (
                          <th key={teamId} className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                            {team?.teamName}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    <tr>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                        Overall Health
                      </td>
                      {selectedTeamsForComparison.map((teamId) => {
                        const team = dashboardData.teams.find((t) => t.teamId === teamId);
                        return (
                          <td key={teamId} className="px-6 py-4 whitespace-nowrap">
                            <span className={`px-3 py-1 rounded-lg font-bold ${team && team.hasScore !== false && Number.isFinite(team.overallHealth) ? getHealthColor(team.overallHealth) : 'bg-gray-100 text-gray-600'}`}>
                              {team && team.hasScore !== false && Number.isFinite(team.overallHealth) ? formatHealthScore(team.overallHealth) : 'N/A'}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                    <tr>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                        Submissions
                      </td>
                      {selectedTeamsForComparison.map((teamId) => {
                        const team = dashboardData.teams.find((t) => t.teamId === teamId);
                        return (
                          <td key={teamId} className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                            {team?.submissionCount || 0}
                          </td>
                        );
                      })}
                    </tr>
                    <tr>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                        Dimensions Tracked
                      </td>
                      {selectedTeamsForComparison.map((teamId) => {
                        const team = dashboardData.teams.find((t) => t.teamId === teamId);
                        return (
                          <td key={teamId} className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                            {team?.dimensions.length || 0}
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-center py-8 text-gray-500">
                <p>Select teams from the dropdown above to compare their metrics</p>
              </div>
            )}
          </div>
        )}
        {/* Actions Tab */}
        {!loading && !error && activeTab === 'actions' && selectedPodTeam && (
          <div className="bg-white rounded-xl shadow-sm border p-6" data-testid="manager-pod-action-board">
            <button
              onClick={() => setSelectedPodTeam(null)}
              className="text-sm text-indigo-600 hover:text-indigo-800 font-medium mb-3 flex items-center gap-1"
              data-testid="pod-board-back-btn"
            >
              ← Back to all teams
            </button>
            <h3 className="text-xl font-semibold text-gray-900 mb-1">{selectedPodTeam.name} — Action Items</h3>
            <p className="text-sm text-gray-500 mb-6">Read-only view of every action item for this pod.</p>
            {podLoading ? (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
              </div>
            ) : podError ? (
              <div className="flex items-center gap-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                {podError}
              </div>
            ) : (
              <PodActionBoard items={podItems} />
            )}
          </div>
        )}
        {!loading && !error && activeTab === 'actions' && !selectedPodTeam && (
          <div className="bg-white rounded-xl shadow-sm border p-6" data-testid="manager-actions-panel">
            <h3 className="text-xl font-semibold text-gray-900 mb-1">Action Items Across Teams</h3>
            <p className="text-sm text-gray-500 mb-6">View open, on-hold, in-progress, and completed action items for teams you supervise. Select a team to open its full action board.</p>
            <ManagerActionSummary
              summary={actionSummary}
              loading={actionSummaryLoading}
              error={actionSummaryError}
              onSelectTeam={openPod}
            />
          </div>
        )}
      </div>
      {showOnboarding && user && (
        <OnboardingModal
          userLevel={(user as any).hierarchyLevelId}
          onDismiss={() => {
            localStorage.setItem(`onboarding_complete:${(user as any).id}`, 'true');
            setShowOnboarding(false);
          }}
        />
      )}
    </div>
  );
}
