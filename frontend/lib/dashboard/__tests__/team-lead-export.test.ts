import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { ActionItem } from '@/lib/api/action-items';
import { HEALTH_DIMENSIONS } from '@/lib/data';
import {
  buildTeamLeadWorkbook,
  createTeamLeadExport,
  teamLeadExportFileName,
} from '@/lib/dashboard/team-lead-export';
import { serializeStyledWorkbook } from '@/lib/dashboard/styled-workbook';
import { ALL_PERIODS, DashboardSubmission, SurveyKind } from '@/lib/dashboard/team-lead-metrics';
import { fillXfIndexes, isThinGreyBorder, parseCells, parseStyles, worksheetXml, xlsxParts, type ParsedStyles, type SheetCell } from './xlsx-parts';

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

    const buffer = serializeStyledWorkbook(workbook);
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

const BLUE = 'DBEAFE';
const LAVENDER = 'EDE9FE';

function member(
  id: string,
  name: string,
  period: string,
  comments: [string, string],
  sessionKey = id || 'hidden',
): DashboardSubmission {
  return {
    sessionId: `session-${sessionKey}-${period}`,
    userId: id,
    userName: name,
    date: '2026-03-15T00:00:00Z',
    surveyType: 'individual',
    assessmentPeriod: period,
    responses: [
      { dimensionId: 'mission', score: 3, trend: 'stable', comment: comments[0] },
      { dimensionId: 'speed', score: 1, trend: 'declining', comment: comments[1] },
    ],
  };
}

function layoutMatches(original: XLSX.WorkSheet, restored: XLSX.WorkSheet) {
  const columns = original['!cols'] ?? [];
  const restoredColumns = restored['!cols'] ?? [];
  expect(restoredColumns).toHaveLength(columns.length);
  columns.forEach((column, index) => {
    expect(Math.abs((restoredColumns[index]?.wch ?? Number.NaN) - (column.wch ?? Number.NaN))).toBeLessThanOrEqual(0.05);
  });
  const rows = original['!rows'] ?? [];
  const restoredRows = restored['!rows'] ?? [];
  expect(restoredRows).toHaveLength(rows.length);
  rows.forEach((row, index) => {
    expect(Math.abs((restoredRows[index]?.hpt ?? Number.NaN) - (row.hpt ?? Number.NaN))).toBeLessThanOrEqual(0.05);
  });
}

function rowCells(cells: SheetCell[], row: number): SheetCell[] {
  return cells.filter((cell) => cell.row === row).sort((left, right) => left.column - right.column);
}

function isIndividualResponseRow(row: unknown[]): boolean {
  // Metadata also contains "Individual"; response rows have a dimension.
  return row[1] === 'Individual'
    && typeof row[3] === 'string'
    && row[3].length > 0;
}

function fillId(styles: ParsedStyles, cell: SheetCell): number {
  expect(cell.style).toEqual(expect.any(Number));
  return styles.xfs[cell.style as number].fillId;
}

function expectGroup(styles: ParsedStyles, cells: SheetCell[], row: number, scoreColumn: number, rgb: string): number {
  const rowSlice = rowCells(cells, row);
  expect(rowSlice.map((cell) => cell.column)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  const fillIds = rowSlice.map((cell) => fillId(styles, cell));
  // Different fill records may encode the same colour.
  // Verify every cell's actual colour, not record identity.
  for (const id of fillIds) {
    expect(styles.fillRgb[id]).toBe(rgb);
  }
  for (const cell of rowSlice) {
    const xf = styles.xfs[cell.style as number];
    expect(isThinGreyBorder(styles, xf.borderId)).toBe(true);
    expect(xf.numFmtId).toBe(0);
    expect(xf.horizontal).toBe(cell.column === scoreColumn ? 'center' : null);
  }
  return fillIds[0];
}

function expectHeaderGrid(styles: ParsedStyles, cells: SheetCell[], row: number) {
  const rowSlice = rowCells(cells, row);
  expect(rowSlice.map((cell) => cell.column)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  for (const cell of rowSlice) {
    const xf = styles.xfs[cell.style as number];
    expect(isThinGreyBorder(styles, xf.borderId)).toBe(true);
    expect(styles.fillRgb[xf.fillId] ?? '').toBe('');
    expect(xf.horizontal).toBeNull();
  }
}

function scoreColumnFrom(cells: SheetCell[], headerRow: number): number {
  const column = rowCells(cells, headerRow).find((cell) => cell.value === 'Score')?.column;
  expect(column).toEqual(expect.any(Number));
  return column as number;
}

describe('individual response group fills', () => {
  const colourSettings = { ...settings, responsesPeriod: ALL_PERIODS };

  it('alternates serialized member groups across section boundaries without writing ids', () => {
    const people = [
      member('user-a', 'Sam', '2026 H1', ['note', '']),
      member('user-b', 'Sam', '2026 H1', ['', 'also']),
      member('user-b', 'Sam', '2026 H2', ['later', '']),
      submission('workshop', 'post_workshop', '2026 H1', 2, 'Workshop'),
    ];
    const workbook = buildTeamLeadWorkbook(people, [], colourSettings);
    const before = rowsOf(workbook, 'Individual Responses');
    const buffer = serializeStyledWorkbook(workbook);
    const parts = xlsxParts(buffer);
    const styles = parseStyles(parts.get('xl/styles.xml') ?? '');
    const blue = new Set(fillXfIndexes(styles, BLUE));
    const lavender = new Set(fillXfIndexes(styles, LAVENDER));
    const groupStyles = new Set([...blue, ...lavender]);
    const sheetXml = worksheetXml(parts, 'Individual Responses');
    const cells = parseCells(sheetXml);
    const read = XLSX.read(buffer, { type: 'buffer', cellStyles: true });

    expect(sheetXml).toMatch(/<dimension ref="[A-Z]+\d+:[A-Z]+\d+"/);
    expect(Math.max(...cells.map((cell) => cell.column))).toBe(7);
    expect(styles.fillRgb).toContain(BLUE);
    expect(styles.fillRgb).toContain(LAVENDER);
    for (const index of groupStyles) {
      const xf = styles.xfs[index];
      expect(xf.numFmtId).toBe(0);
      expect(isThinGreyBorder(styles, xf.borderId)).toBe(true);
      expect(styles.fontRgb[xf.fontId]).toBe('1F2937');
    }

    const memberRows = before
      .map((row, index) => ({ row, number: index + 1 }))
      .filter((item) => isIndividualResponseRow(item.row));
    expect(memberRows.map((item) => [item.row[0], item.row[3], item.row[7] ?? ''])).toEqual([
      ['Sam', 'Mission', 'note'],
      ['Sam', 'Speed', ''],
      ['Sam', 'Mission', ''],
      ['Sam', 'Speed', 'also'],
      ['Sam', 'Mission', 'later'],
      ['Sam', 'Speed', ''],
    ]);
    // This fixture has three member/period groups with two dimension rows each.
    // Adjacent members do not require a blank separator row.
    const groups = [
      memberRows.slice(0, 2).map((item) => item.number),
      memberRows.slice(2, 4).map((item) => item.number),
      memberRows.slice(4, 6).map((item) => item.number),
    ];
    expect(groups.map((group) => group.length)).toEqual([2, 2, 2]);
    const headerRows = before
      .map((row, index) => ({ row, number: index + 1 }))
      .filter((item) => item.row[0] === 'Member')
      .map((item) => item.number);
    expect(headerRows).toHaveLength(2);
    const scoreColumn = scoreColumnFrom(cells, headerRows[0]);
    expect(scoreColumnFrom(cells, headerRows[1])).toBe(scoreColumn);
    for (const headerRow of headerRows) expectHeaderGrid(styles, cells, headerRow);
    const first = expectGroup(styles, cells, groups[0][0], scoreColumn, BLUE);
    expect(expectGroup(styles, cells, groups[0][1], scoreColumn, BLUE)).toBe(first);
    const second = expectGroup(styles, cells, groups[1][0], scoreColumn, LAVENDER);
    expect(expectGroup(styles, cells, groups[1][1], scoreColumn, LAVENDER)).toBe(second);
    expect(second).not.toBe(first);
    const third = expectGroup(styles, cells, groups[2][0], scoreColumn, BLUE);
    expect(expectGroup(styles, cells, groups[2][1], scoreColumn, BLUE)).toBe(third);
    expect(third).not.toBe(second);

    const blankComment = rowCells(cells, groups[0][1]).find((cell) => cell.column === 7);
    expect(blankComment?.value).toBe('');
    expect(fillId(styles, blankComment as SheetCell)).toBe(first);
    expect(isThinGreyBorder(styles, styles.xfs[blankComment?.style as number].borderId)).toBe(true);
    const score = rowCells(cells, groups[0][0]).find((cell) => cell.column === scoreColumn);
    expect(score?.type).toBeNull();
    expect(score?.value).toBe('3');
    expect(styles.fillRgb[fillId(styles, score as SheetCell)]).toBe(BLUE);
    expect(styles.xfs[score?.style as number].horizontal).toBe('center');
    expect(styles.xfs[score?.style as number].numFmtId).toBe(0);
    const nameCell = rowCells(cells, groups[0][0]).find((cell) => cell.column === 0);
    expect(styles.xfs[nameCell?.style as number].horizontal).toBeNull();

    for (const item of before.map((row, index) => ({ row, number: index + 1 }))) {
      const isMember = isIndividualResponseRow(item.row);
      const isHeader = item.row[0] === 'Member';
      if (!isMember && item.row.length > 0) {
        for (const cell of rowCells(cells, item.number)) {
          expect(groupStyles.has(cell.style ?? -1)).toBe(false);
          if (!isHeader && cell.style != null) {
            expect(isThinGreyBorder(styles, styles.xfs[cell.style].borderId)).toBe(false);
            expect(styles.xfs[cell.style].horizontal).not.toBe('center');
          }
        }
      }
    }
    expect(sheetXml).not.toContain('user-a');
    expect(sheetXml).not.toContain('user-b');
    expect(sheetXml).not.toContain('session-');
    expect(sheetXml).not.toContain('Workshop');
    expect(rowsOf(read, 'Individual Responses')).toEqual(before);

    for (const name of ['Summary', 'Distribution', 'Action Items']) {
      for (const cell of parseCells(worksheetXml(parts, name))) {
        expect(groupStyles.has(cell.style ?? -1)).toBe(false);
        if (cell.style != null) expect(isThinGreyBorder(styles, styles.xfs[cell.style].borderId)).toBe(false);
      }
      layoutMatches(workbook.Sheets[name], read.Sheets[name]);
      expect(rowsOf(read, name)).toEqual(rowsOf(workbook, name));
    }
    layoutMatches(workbook.Sheets['Individual Responses'], read.Sheets['Individual Responses']);
    const firstMember = read.Sheets['Individual Responses'][XLSX.utils.encode_cell({ r: groups[0][0] - 1, c: 0 })] as XLSX.CellObject;
    expect(firstMember.s.fgColor.rgb).toBe(BLUE);
  });

  it('keeps one fill for a single member and none when the response section is empty', () => {
    const single = buildTeamLeadWorkbook([member('user-a', 'Sam', '2026 H1', ['note', ''])], [], colourSettings);
    const singleParts = xlsxParts(serializeStyledWorkbook(single));
    const singleStyles = parseStyles(singleParts.get('xl/styles.xml') ?? '');
    const singleCells = parseCells(worksheetXml(singleParts, 'Individual Responses'));
    const memberNumbers = rowsOf(single, 'Individual Responses')
      .map((row, index) => ({ row, number: index + 1 }))
      .filter((item) => isIndividualResponseRow(item.row))
      .map((item) => item.number);
    const headerRow = rowsOf(single, 'Individual Responses').findIndex((row) => row[0] === 'Member') + 1;
    const scoreColumn = scoreColumnFrom(singleCells, headerRow);
    expectHeaderGrid(singleStyles, singleCells, headerRow);
    const fill = expectGroup(singleStyles, singleCells, memberNumbers[0], scoreColumn, BLUE);
    expect(expectGroup(singleStyles, singleCells, memberNumbers[1], scoreColumn, BLUE)).toBe(fill);
    expect(fillXfIndexes(singleStyles, LAVENDER)).toEqual([]);
    const average = rowsOf(single, 'Individual Responses').findIndex((row) => row[0] === 'Team Average');
    const averageCells = rowCells(singleCells, average + 1);
    expect(averageCells.length).toBeGreaterThan(0);
    for (const cell of averageCells) {
      if (cell.style == null) continue;
      const xf = singleStyles.xfs[cell.style];
      expect(singleStyles.fillRgb[xf.fillId] ?? '').not.toBe(BLUE);
      expect(isThinGreyBorder(singleStyles, xf.borderId)).toBe(false);
      expect(xf.horizontal).not.toBe('center');
    }

    const empty = buildTeamLeadWorkbook(
      [submission('workshop', 'post_workshop', '2026 H1', 2, 'Workshop')],
      [],
      colourSettings,
    );
    const emptyStyles = xlsxParts(serializeStyledWorkbook(empty)).get('xl/styles.xml') ?? '';
    expect(emptyStyles).not.toContain(BLUE);
    expect(emptyStyles).not.toContain(LAVENDER);
    expect(emptyStyles).not.toContain('CBD5E1');
    expect(rowsOf(empty, 'Individual Responses')).toContainEqual(['No individual responses for this period']);
  });

  it('separates identical display names that have no user id', () => {
    const workbook = buildTeamLeadWorkbook([
      member('', 'Member', '2026 H1', ['one', ''], 'hidden-left'),
      member('', 'Member', '2026 H1', ['two', ''], 'hidden-right'),
    ], [], colourSettings);
    const parts = xlsxParts(serializeStyledWorkbook(workbook));
    const styles = parseStyles(parts.get('xl/styles.xml') ?? '');
    const cells = parseCells(worksheetXml(parts, 'Individual Responses'));
    const memberNumbers = rowsOf(workbook, 'Individual Responses')
      .map((row, index) => ({ row, number: index + 1 }))
      .filter((item) => isIndividualResponseRow(item.row))
      .map((item) => item.number);
    const headerRow = rowsOf(workbook, 'Individual Responses').findIndex((row) => row[0] === 'Member') + 1;
    const scoreColumn = scoreColumnFrom(cells, headerRow);
    const first = expectGroup(styles, cells, memberNumbers[0], scoreColumn, BLUE);
    expect(expectGroup(styles, cells, memberNumbers[1], scoreColumn, BLUE)).toBe(first);
    const second = expectGroup(styles, cells, memberNumbers[2], scoreColumn, LAVENDER);
    expect(expectGroup(styles, cells, memberNumbers[3], scoreColumn, LAVENDER)).toBe(second);
    expect(second).not.toBe(first);
    const sheetXml = worksheetXml(parts, 'Individual Responses');
    expect(sheetXml).not.toContain('session-');
    expect(sheetXml).not.toContain('hidden-left');
    expect(sheetXml).not.toContain('hidden-right');
  });
});
