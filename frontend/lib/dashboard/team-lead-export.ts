import * as XLSX from 'xlsx';
import type { ActionItem } from '@/lib/api/action-items';
import { formatMonthYear, formatPeriodLabel } from '@/lib/assessment-period';
import { formatDueDateLong } from '@/lib/date-format';
import { HEALTH_DIMENSIONS } from '@/lib/data';
import {
  ALL_PERIODS,
  DashboardSubmission,
  equalPeriodAverages,
  individualPeriodGroups,
  parseDashboardResponses,
  periodHeading,
  responseDistribution,
  scoreBandLabel,
  surveyTypeLabel,
  SurveyKind,
} from '@/lib/dashboard/team-lead-metrics';
import { applyAlternatingGroupFills, type GroupSpan, type TableBand } from '@/lib/dashboard/styled-workbook';

export interface TeamLeadExportSettings {
  podName: string;
  radarSurveyType: SurveyKind;
  distributionSurveyType: SurveyKind;
  distributionPeriod: string;
  /** A stored period, or ALL_PERIODS. */
  responsesPeriod: string;
}

/** Long text is capped so a comment cannot stretch the sheet. SheetJS community does not persist wrap alignment. */
const LONG_TEXT_CAP = 48;

export function teamLeadExportFileName(podName: string): string {
  const slug = podName.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') || 'pod';
  return `health-check-${slug}.xlsx`;
}

export function periodScopeLabel(period: string): string {
  if (!period) return 'Period not recorded';
  const label = formatPeriodLabel(period);
  return label === period ? period : `${label} (${period})`;
}

function applySheetLayout(sheet: XLSX.WorkSheet, rows: (string | number | null)[][]): void {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const maxLens = Array.from({ length: width }, () => 0);
  rows.forEach((row) => {
    row.forEach((cell, column) => {
      const text = cell == null ? '' : String(cell);
      maxLens[column] = Math.max(maxLens[column], Math.min(text.length, LONG_TEXT_CAP));
    });
  });
  sheet['!cols'] = maxLens.map((len) => ({ wch: Math.max(len + 2, 12) }));
  sheet['!rows'] = rows.map((row) => {
    const lines = row.reduce<number>((max, cell, column) => {
      const text = cell == null ? '' : String(cell);
      const columnWidth = sheet['!cols']?.[column]?.wch || LONG_TEXT_CAP;
      return Math.max(max, Math.ceil(text.length / columnWidth) || 1);
    }, 1);
    return { hpt: Math.min(15 * lines + 4, 90) };
  });
  // xlsx 0.18.5 does not persist alignment.wrapText. Column width and row
  // height are applied instead; long text stays in the cell and is not clipped
  // out of the file, but Excel will not wrap it automatically.
}

function sheetFromRows(rows: (string | number | null)[][]): XLSX.WorkSheet {
  const normalized = rows.map((row) => row.map((cell) => (cell == null ? '' : cell)));
  const sheet = XLSX.utils.aoa_to_sheet(normalized);
  applySheetLayout(sheet, rows);
  return sheet;
}

function scoreLabel(score: number): string {
  if (score === 3) return 'Green';
  if (score === 2) return 'Yellow';
  return 'Red';
}

function actionStatusLabel(status: string): string {
  return status === 'in_progress' ? 'In Progress' : status === 'done' ? 'Done' : 'Open';
}

function summaryRows(submissions: DashboardSubmission[], settings: TeamLeadExportSettings): (string | number | null)[][] {
  const averages = equalPeriodAverages(submissions, settings.radarSurveyType, HEALTH_DIMENSIONS);
  const rows: (string | number | null)[][] = [
    ['Pod', settings.podName],
    ['Survey type', surveyTypeLabel(settings.radarSurveyType)],
    ['Scope', 'All periods'],
    ['Weighting', 'Equal weight per assessment period'],
    [],
    ['Dimension', 'Average Score', 'Band', 'Periods averaged'],
  ];
  for (const average of averages) {
    rows.push([
      average.dimension,
      average.averageScore,
      average.averageScore == null ? '' : scoreBandLabel(average.averageScore),
      average.periodCount,
    ]);
  }
  return rows;
}

function distributionRows(submissions: DashboardSubmission[], settings: TeamLeadExportSettings): (string | number | null)[][] {
  const distribution = responseDistribution(
    submissions,
    settings.distributionSurveyType,
    settings.distributionPeriod,
    HEALTH_DIMENSIONS,
  );
  const rows: (string | number | null)[][] = [
    ['Pod', settings.podName],
    ['Survey type', surveyTypeLabel(settings.distributionSurveyType)],
    ['Assessment period', periodScopeLabel(settings.distributionPeriod)],
    [],
  ];
  if (distribution.submissionCount === 0 || distribution.rows.length === 0) {
    rows.push(['No distribution data for this survey type and period']);
    return rows;
  }
  rows.push(['Dimension', 'Green', 'Yellow', 'Red', 'Total', 'Health Score', 'Band']);
  for (const row of distribution.rows) {
    rows.push([
      row.dimension,
      row.green,
      row.yellow,
      row.red,
      row.total,
      row.healthScore,
      row.healthScore == null ? '' : scoreBandLabel(row.healthScore),
    ]);
  }
  return rows;
}

function responseRows(
  submissions: DashboardSubmission[],
  settings: TeamLeadExportSettings,
): { rows: (string | number | null)[][]; memberGroups: GroupSpan[]; tables: TableBand[] } {
  const periodGroups = individualPeriodGroups(submissions, settings.responsesPeriod);
  const scope = settings.responsesPeriod === ALL_PERIODS
    ? 'All periods'
    : periodScopeLabel(settings.responsesPeriod);
  const rows: (string | number | null)[][] = [
    ['Pod', settings.podName],
    ['Survey type', 'Individual'],
    ['Scope', scope],
    [],
  ];
  const memberGroups: GroupSpan[] = [];
  const tables: TableBand[] = [];
  if (periodGroups.length === 0) {
    rows.push(['No individual responses for this period']);
    return { rows, memberGroups, tables };
  }
  const memberHeader = ['Member', 'Survey Type', 'Date', 'Dimension', 'Score', 'Score Label', 'Trend', 'Comment'];
  const scoreColumn = memberHeader.indexOf('Score');
  const siblingPeriods = periodGroups.map((group) => group.period);
  for (const group of periodGroups) {
    rows.push([periodHeading(group.period, siblingPeriods)]);
    tables.push({ headerRow: rows.length, columns: memberHeader.length, scoreColumn });
    rows.push(memberHeader);
    for (const submission of group.submissions) {
      // Display names can repeat. The user id keeps those responses apart and is not exported.
      const key = submission.userId ? `user:${submission.userId}` : `session:${submission.sessionId}`;
      for (const dimension of HEALTH_DIMENSIONS) {
        const response = submission.responses.find((item) => item.dimensionId === dimension.id);
        if (!response) continue;
        memberGroups.push({ row: rows.length, columns: memberHeader.length, key });
        rows.push([
          submission.userName,
          'Individual',
          submission.date ? formatMonthYear(submission.date) : '',
          dimension.name,
          response.score,
          scoreLabel(response.score),
          response.trend,
          response.comment,
        ]);
      }
    }
    for (const dimension of HEALTH_DIMENSIONS) {
      const scores = group.submissions
        .map((submission) => submission.responses.find((item) => item.dimensionId === dimension.id)?.score)
        .filter((score): score is number => score !== undefined);
      if (scores.length === 0) continue;
      const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
      rows.push(['Team Average', '', '', dimension.name, average, '', '', '']);
    }
    rows.push([]);
  }
  return { rows, memberGroups, tables };
}

function actionRows(actionItems: ActionItem[]): (string | number | null)[][] {
  if (actionItems.length === 0) {
    return [['Title'], ['No action items']];
  }
  const rows: (string | number | null)[][] = [[
    'Title',
    'Dimension',
    'Status',
    'Assigned To',
    'Due Date',
    'Description',
    'Created By',
    'Created At',
  ]];
  for (const item of actionItems) {
    rows.push([
      item.title,
      item.dimensionName || '',
      actionStatusLabel(item.status),
      item.assigneeName || '',
      item.dueDate ? (formatDueDateLong(item.dueDate.slice(0, 10)) ?? '') : '',
      item.description || '',
      item.createdByName || '',
      new Date(item.createdAt).toLocaleDateString(),
    ]);
  }
  return rows;
}

export function buildTeamLeadWorkbook(
  submissions: DashboardSubmission[],
  actionItems: ActionItem[],
  settings: TeamLeadExportSettings,
): XLSX.WorkBook {
  const individual = responseRows(submissions, settings);
  const individualSheet = sheetFromRows(individual.rows);
  applyAlternatingGroupFills(individualSheet, individual.memberGroups, individual.tables);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheetFromRows(summaryRows(submissions, settings)), 'Summary');
  XLSX.utils.book_append_sheet(workbook, individualSheet, 'Individual Responses');
  XLSX.utils.book_append_sheet(workbook, sheetFromRows(distributionRows(submissions, settings)), 'Distribution');
  XLSX.utils.book_append_sheet(workbook, sheetFromRows(actionRows(actionItems)), 'Action Items');
  return workbook;
}

export async function createTeamLeadExport(input: {
  settings: TeamLeadExportSettings;
  loadSubmissions: () => Promise<unknown>;
  loadActionItems: () => Promise<ActionItem[]>;
}): Promise<XLSX.WorkBook> {
  const settings: TeamLeadExportSettings = { ...input.settings };
  const payload = await input.loadSubmissions();
  const submissions = parseDashboardResponses(payload);
  const actionItems = await input.loadActionItems();
  if (!Array.isArray(actionItems)) {
    throw new Error('Action items response is incomplete');
  }
  return buildTeamLeadWorkbook(submissions, actionItems, settings);
}
