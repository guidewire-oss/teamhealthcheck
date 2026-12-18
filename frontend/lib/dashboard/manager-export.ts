import * as XLSX from 'xlsx';
import { formatPeriodLabel } from '@/lib/assessment-period';
import { formatDueDateLong } from '@/lib/date-format';
import { HEALTH_DIMENSIONS } from '@/lib/data';
import {
  completedSubmissionCount,
  contributingHealthAverage,
  ManagerSummaryTeam,
} from '@/lib/dashboard/manager-summary';
import { applyAlternatingGroupFills, type GroupSpan, type TableBand } from '@/lib/dashboard/styled-workbook';

export interface ManagerActionExport {
  teamName: string;
  title: string;
  dimensionName?: string | null;
  status: string;
  assigneeName?: string | null;
  dueDate?: string | null;
  description?: string | null;
  createdByName?: string | null;
  createdAt: string;
}

function band(avg: number): string {
  if (avg >= 2.7) return 'Excellent';
  if (avg >= 2.3) return 'Good';
  if (avg >= 1.7) return 'Fair';
  return 'Poor';
}

function statusLabel(status: string): string {
  return status === 'in_progress' ? 'In Progress' : status === 'done' ? 'Done' : 'Open';
}

/** Same content-fit rules as the Team Lead exporter: pad by 2, floor 12, cap long text at 48. */
const LONG_TEXT_CAP = 48;

function applyContentLayout(sheet: XLSX.WorkSheet, rows: (string | number | null)[][]): void {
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
}

function sheetFromRows(rows: (string | number | null)[][]): XLSX.WorkSheet {
  const normalized = rows.map((row) => row.map((cell) => (cell == null ? '' : cell)));
  const sheet = XLSX.utils.aoa_to_sheet(normalized);
  applyContentLayout(sheet, rows);
  return sheet;
}

export function buildManagerWorkbook(
  teams: ManagerSummaryTeam[],
  period: string,
  actionItems: ManagerActionExport[],
): XLSX.WorkBook {
  const average = contributingHealthAverage(teams);
  const submissions = completedSubmissionCount(teams);
  const summaryRows: (string | number | null)[][] = [
    ['Survey type', 'Post-workshop'],
    ['Assessment period', formatPeriodLabel(period)],
    ['Stored period', period],
    ['Overall health score', average],
    ['Contributing teams', teams.filter((team) => team.hasScore).length],
    ['Total submissions', submissions],
    ['Total teams', teams.length],
    [],
    ['Team', 'Overall Health Score', 'Band', 'Submission Count'],
  ];
  for (const team of teams) {
    summaryRows.push([
      team.teamName,
      team.hasScore ? team.overallHealth : '',
      team.hasScore && team.overallHealth != null ? band(team.overallHealth) : '',
      team.submissionCount,
    ]);
  }

  const dimensionHeader = ['Team', 'Dimension', 'Average Score', 'Band', 'Response Count'];
  const dimensionRows: (string | number)[][] = [dimensionHeader];
  const dimensionGroups: GroupSpan[] = [];
  for (let teamIndex = 0; teamIndex < teams.length; teamIndex += 1) {
    const team = teams[teamIndex];
    const key = team.teamId ? `team:${team.teamId}` : `team-index:${teamIndex}`;
    for (const dimension of team.dimensions) {
      dimensionGroups.push({ row: dimensionRows.length, columns: dimensionHeader.length, key });
      const info = HEALTH_DIMENSIONS.find((item) => item.id === dimension.dimensionId);
      dimensionRows.push([
        team.teamName,
        info?.name || dimension.dimensionId,
        dimension.avgScore,
        band(dimension.avgScore),
        dimension.responseCount,
      ]);
    }
  }

  const actionRows: (string | number)[][] = actionItems.length === 0
    ? [['Title'], ['No action items']]
    : [[
      'Team', 'Title', 'Dimension', 'Status', 'Assigned To', 'Due Date', 'Description', 'Created By', 'Created At',
    ], ...actionItems.map((item) => [
      item.teamName,
      item.title,
      item.dimensionName || '',
      statusLabel(item.status),
      item.assigneeName || '',
      item.dueDate ? (formatDueDateLong(item.dueDate.slice(0, 10)) ?? '') : '',
      item.description || '',
      item.createdByName || '',
      new Date(item.createdAt).toLocaleDateString(),
    ])];

  const dimensionSheet = sheetFromRows(dimensionRows);
  const dimensionTable: TableBand = {
    headerRow: 0,
    columns: dimensionHeader.length,
    scoreColumn: dimensionHeader.indexOf('Average Score'),
  };
  applyAlternatingGroupFills(dimensionSheet, dimensionGroups, [dimensionTable]);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheetFromRows(summaryRows), 'Team Summary');
  XLSX.utils.book_append_sheet(workbook, dimensionSheet, 'Dimension Breakdown');
  XLSX.utils.book_append_sheet(workbook, sheetFromRows(actionRows), 'Action Items');
  return workbook;
}
