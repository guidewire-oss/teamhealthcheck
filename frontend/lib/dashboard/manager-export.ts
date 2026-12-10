import * as XLSX from 'xlsx';
import { formatPeriodLabel } from '@/lib/assessment-period';
import { formatDueDateLong } from '@/lib/date-format';
import { HEALTH_DIMENSIONS } from '@/lib/data';
import {
  completedSubmissionCount,
  contributingHealthAverage,
  ManagerSummaryTeam,
} from '@/lib/dashboard/manager-summary';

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

  const dimensionRows: (string | number)[][] = [['Team', 'Dimension', 'Average Score', 'Band', 'Response Count']];
  for (const team of teams) {
    for (const dimension of team.dimensions) {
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

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summaryRows), 'Team Summary');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(dimensionRows), 'Dimension Breakdown');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(actionRows), 'Action Items');
  return workbook;
}
