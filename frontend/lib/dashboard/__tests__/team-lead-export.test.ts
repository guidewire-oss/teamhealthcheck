import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { ActionItem } from '@/lib/api/action-items';
import { HEALTH_DIMENSIONS } from '@/lib/data';
import {
  buildTeamLeadWorkbook,
  createTeamLeadExport,
  teamLeadExportFileName,
} from '@/lib/dashboard/team-lead-export';
import { ALL_PERIODS, DashboardSubmission, SurveyKind } from '@/lib/dashboard/team-lead-metrics';

function submission(
  id: string,
  surveyType: SurveyKind,
  period: string,
  score: number,
  userName: string,
  comment = '',
): DashboardSubmission {
  return {
    sessionId: id,
    userId: id,
    userName,
    date: '2026-03-15T00:00:00Z',
    surveyType,
    assessmentPeriod: period,
    responses: HEALTH_DIMENSIONS.map((dimension) => ({
      dimensionId: dimension.id,
      score,
      trend: 'stable',
      comment: dimension.id === 'mission' ? comment : '',
    })),
  };
}

function rowsOf(workbook: XLSX.WorkBook, sheetName: string): (string | number)[][] {
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' }) as (string | number)[][];
  return rows.map((row) => {
    const trimmed = [...row];
    while (trimmed.length > 0 && trimmed[trimmed.length - 1] === '') trimmed.pop();
    return trimmed;
  });
}

function apiPayload(rows: DashboardSubmission[]) {
  return {
    responses: rows.map((row) => ({
      sessionId: row.sessionId,
      userId: row.userId,
      userName: row.userName,
      date: row.date,
      surveyType: row.surveyType,
      assessmentPeriod: row.assessmentPeriod,
      dimensions: row.responses,
    })),
  };
}

const individualH1 = [1, 1].map((score, index) =>
  submission(`ind-h1-${index}`, 'individual', '2026 H1', score, `Member ${index}`, index === 0 ? 'Keep this comment when the card is collapsed' : ''));
const individualH2 = Array.from({ length: 8 }, (_, index) =>
  submission(`ind-h2-${index}`, 'individual', '2026 H2', 3, `Later ${index}`));
const workshop = submission('pw', 'post_workshop', '2026 H1', 1, 'Workshop');
const submissions = [...individualH1, ...individualH2, workshop];

const settings = {
  podName: 'Falcons',
  radarSurveyType: 'individual' as const,
  distributionSurveyType: 'post_workshop' as const,
  distributionPeriod: '2026 H1',
  responsesPeriod: ALL_PERIODS,
};

const actionItem = {
  id: 'a1',
  teamId: 'team-1',
  dimensionId: 'mission',
  dimensionName: 'Mission',
  createdBy: 'lead',
  createdByName: 'Taylor',
  assignedTo: null,
  assigneeName: '',
  title: 'Clarify the roadmap',
  description: 'x'.repeat(180),
  status: 'open' as const,
  dueDate: null,
  assessmentPeriod: null,
  createdAt: '2026-03-01T00:00:00Z',
  updatedAt: '2026-03-01T00:00:00Z',
} satisfies ActionItem;

describe('team lead workbook', () => {
  const workbook = buildTeamLeadWorkbook(submissions, [actionItem], settings);

  it('uses each tab setting and does not add a Trends sheet', () => {
    expect(workbook.SheetNames).toEqual(['Summary', 'Individual Responses', 'Distribution', 'Action Items']);
    expect(teamLeadExportFileName('Falcons')).toBe('health-check-falcons.xlsx');
    expect(teamLeadExportFileName('Falcons')).not.toContain('2026');

    const summary = rowsOf(workbook, 'Summary');
    expect(summary).toContainEqual(['Pod', 'Falcons']);
    expect(summary).toContainEqual(['Survey type', 'Individual']);
    expect(summary).toContainEqual(['Scope', 'All periods']);
    const mission = summary.find((row) => row[0] === 'Mission');
    expect(mission?.[1]).toBe(2);
    expect(mission?.[1]).not.toBeCloseTo(2.6);

    const distribution = rowsOf(workbook, 'Distribution');
    expect(distribution).toContainEqual(['Survey type', 'Post-workshop']);
    expect(distribution).toContainEqual(['Assessment period', 'H1 2026 (2026 H1)']);
    const distributedMission = distribution.find((row) => row[0] === 'Mission');
    expect(distributedMission).toEqual(['Mission', 0, 0, 1, 1, 1, 'Poor']);

    const responses = rowsOf(workbook, 'Individual Responses');
    expect(responses).toContainEqual(['Scope', 'All periods']);
    expect(responses).toContainEqual(['H1 2026']);
    expect(responses).toContainEqual(['H2 2026']);
    expect(responses.some((row) => row.includes('Workshop'))).toBe(false);
    expect(responses.some((row) => String(row[7]).includes('collapsed'))).toBe(true);
    const h1Average = responses.filter((row) => row[0] === 'Team Average' && row[3] === 'Mission');
    expect(h1Average.map((row) => row[4])).toEqual([1, 3]);

    const actions = rowsOf(workbook, 'Action Items');
    expect(actions[0][0]).toBe('Title');
    expect(actions.some((row) => row[0] === 'Clarify the roadmap')).toBe(true);
  });

  it('sizes columns from their content and caps long text', () => {
    const actions = workbook.Sheets['Action Items'];
    const descriptionWidth = actions['!cols']?.[5]?.wch ?? 0;
    expect(descriptionWidth).toBeGreaterThanOrEqual(12);
    expect(descriptionWidth).toBeLessThanOrEqual(50);
    expect(actions['!rows']?.[1]?.hpt).toBeGreaterThan(15);

    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    const roundTrip = XLSX.read(buffer, { type: 'buffer', cellStyles: true });
    expect(roundTrip.Sheets['Action Items']['!cols']?.[5]?.wch).toBeLessThanOrEqual(50);
    expect(roundTrip.Sheets['Action Items']['!rows']?.[1]?.hpt).toBeGreaterThan(15);
    const styledCell = roundTrip.Sheets['Action Items'].F2 as XLSX.CellObject | undefined;
    expect(styledCell?.s).not.toMatchObject({ alignment: { wrapText: true } });
  });
});

describe('createTeamLeadExport', () => {
  it('keeps the settings captured before the requests finish', async () => {
    const live = { ...settings };
    const workbook = await createTeamLeadExport({
      settings: live,
      loadSubmissions: async () => {
        live.radarSurveyType = 'post_workshop';
        live.responsesPeriod = '2026 H2';
        return apiPayload(submissions);
      },
      loadActionItems: async () => [],
    });
    const summary = rowsOf(workbook, 'Summary');
    expect(summary).toContainEqual(['Survey type', 'Individual']);
    const responses = rowsOf(workbook, 'Individual Responses');
    expect(responses).toContainEqual(['Scope', 'All periods']);
  });

  it('does not build a workbook when a required request fails', async () => {
    await expect(createTeamLeadExport({
      settings,
      loadSubmissions: async () => {
        throw new Error('survey data unavailable');
      },
      loadActionItems: async () => [],
    })).rejects.toThrow('survey data unavailable');

    await expect(createTeamLeadExport({
      settings,
      loadSubmissions: async () => ({ responses: [] }),
      loadActionItems: async () => {
        throw new Error('action items unavailable');
      },
    })).rejects.toThrow('action items unavailable');
  });
});
