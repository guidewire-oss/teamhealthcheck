import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildManagerWorkbook } from '@/lib/dashboard/manager-export';
import { ManagerSummaryTeam } from '@/lib/dashboard/manager-summary';
import { serializeStyledWorkbook } from '@/lib/dashboard/styled-workbook';
import { fillXfIndexes, isThinGreyBorder, parseCells, parseStyles, worksheetXml, xlsxParts, type ParsedStyles, type SheetCell } from './xlsx-parts';

function team(id: string, name: string, score: number | null): ManagerSummaryTeam {
  return {
    teamId: id,
    teamName: name,
    submissionCount: score == null ? 0 : 1,
    overallHealth: score,
    hasScore: score != null,
    dimensions: score == null ? [] : [{ dimensionId: 'mission', avgScore: score, responseCount: 1 }],
  };
}

describe('manager workbook', () => {
  it('exports the post-workshop summary for the selected period and no trends sheet', () => {
    const teams = [
      team('a', 'Alpha', 1),
      team('b', 'Beta', 2),
      team('c', 'Gamma', 3),
      team('d', 'Delta', null),
    ];
    const workbook = buildManagerWorkbook(teams, '2026 H1', []);
    expect(workbook.SheetNames).toEqual(['Team Summary', 'Dimension Breakdown', 'Action Items']);
    const rows = (XLSX.utils.sheet_to_json(workbook.Sheets['Team Summary'], { header: 1, raw: true, defval: '' }) as (string | number)[][])
      .map((row) => {
        const trimmed = [...row];
        while (trimmed.length > 0 && trimmed[trimmed.length - 1] === '') trimmed.pop();
        return trimmed;
      });
    expect(rows).toContainEqual(['Survey type', 'Post-workshop']);
    expect(rows).toContainEqual(['Assessment period', 'H1 2026']);
    expect(rows).toContainEqual(['Overall health score', 2]);
    expect(rows).toContainEqual(['Total submissions', 3]);
    expect(rows).toContainEqual(['Total teams', 4]);
    expect(rows.find((row) => row[0] === 'Delta')?.[1]).toBe('');
    expect(rows.find((row) => row[0] === 'Delta')?.[3]).toBe(0);
  });

  it('keeps the fetched payload order instead of sorting by health', () => {
    const teams = [
      team('alpha', 'Alpha', 2.5),
      team('beta', 'Beta', 1.5),
      team('none', 'Unscored', null),
    ];
    const workbook = buildManagerWorkbook(teams, '2026 H2', []);
    const summary = XLSX.utils.sheet_to_json(workbook.Sheets['Team Summary'], { header: 1, raw: true, defval: '' }) as (string | number)[][];
    const header = summary.findIndex((row) => row[0] === 'Team' && row[1] === 'Overall Health Score');
    expect(summary.slice(header + 1, header + 4).map((row) => row[0])).toEqual(['Alpha', 'Beta', 'Unscored']);

    const dimensions = XLSX.utils.sheet_to_json(workbook.Sheets['Dimension Breakdown'], { header: 1, raw: true, defval: '' }) as (string | number)[][];
    expect(dimensions.slice(1).map((row) => row[0])).toEqual(['Alpha', 'Beta']);
  });

  it('sizes every populated column on every sheet and keeps the values', () => {
    const teams = [
      {
        ...team('alpha', 'Alpha Squad', 2),
        dimensions: [
          { dimensionId: 'mission', avgScore: 2, responseCount: 4 },
          { dimensionId: 'speed', avgScore: 3, responseCount: 4 },
        ],
      },
      {
        ...team('same-name', 'Alpha Squad', 1),
        teamId: 'other',
        dimensions: [{ dimensionId: 'mission', avgScore: 1, responseCount: 1 }],
      },
    ];
    const workbook = buildManagerWorkbook(teams, '2026 H1', [{
      teamName: 'Alpha Squad',
      title: 'Follow up',
      dimensionName: 'Mission',
      status: 'open',
      assigneeName: '',
      dueDate: null,
      description: 'x'.repeat(180),
      createdByName: 'Taylor',
      createdAt: '2026-03-01T00:00:00Z',
    }]);

    const dimensions = XLSX.utils.sheet_to_json(workbook.Sheets['Dimension Breakdown'], { header: 1, raw: true, defval: '' }) as (string | number)[][];
    expect(dimensions.slice(1).map((row) => [row[0], row[1], row[2]])).toEqual([
      ['Alpha Squad', 'Mission', 2],
      ['Alpha Squad', 'Speed', 3],
      ['Alpha Squad', 'Mission', 1],
    ]);

    expect(workbook.Sheets['Team Summary']['!cols']).toHaveLength(4);
    expect(workbook.Sheets['Dimension Breakdown']['!cols']).toHaveLength(5);
    expect(workbook.Sheets['Action Items']['!cols']).toHaveLength(9);
    for (const name of workbook.SheetNames) {
      expect(workbook.Sheets[name]['!cols']?.every((column) => (column.wch ?? 0) >= 12 && (column.wch ?? 0) <= 50)).toBe(true);
    }
    expect(workbook.Sheets['Action Items']['!cols']?.[6]?.wch).toBe(50);

    const buffer = serializeStyledWorkbook(workbook);
    // SheetJS only parses <cols> and row heights when cellStyles is enabled.
    const roundTrip = XLSX.read(buffer, { type: 'buffer', cellStyles: true });
    expect(roundTrip.SheetNames).toEqual(['Team Summary', 'Dimension Breakdown', 'Action Items']);
    const expectWidth = (actual: number | undefined, expected: number | undefined) => {
      expect(actual).toEqual(expect.any(Number));
      expect(Math.abs((actual as number) - (expected as number))).toBeLessThanOrEqual(0.05);
    };
    expect(roundTrip.Sheets['Team Summary']['!cols']).toHaveLength(4);
    expect(roundTrip.Sheets['Dimension Breakdown']['!cols']).toHaveLength(5);
    expect(roundTrip.Sheets['Action Items']['!cols']).toHaveLength(9);
    expectWidth(
      roundTrip.Sheets['Team Summary']['!cols']?.[0]?.wch,
      workbook.Sheets['Team Summary']['!cols']?.[0]?.wch,
    );
    expectWidth(roundTrip.Sheets['Action Items']['!cols']?.[6]?.wch, 50);
    const descriptionHeight = workbook.Sheets['Action Items']['!rows']?.[1]?.hpt;
    expect(descriptionHeight).toBeGreaterThan(15);
    expectWidth(roundTrip.Sheets['Action Items']['!rows']?.[1]?.hpt, descriptionHeight);
    const roundTripDimensions = XLSX.utils.sheet_to_json(
      roundTrip.Sheets['Dimension Breakdown'],
      { header: 1, raw: true, defval: '' },
    ) as (string | number)[][];
    expect(roundTripDimensions.slice(1).map((row) => [row[0], row[1], row[2]])).toEqual([
      ['Alpha Squad', 'Mission', 2],
      ['Alpha Squad', 'Speed', 3],
      ['Alpha Squad', 'Mission', 1],
    ]);
  });
});

const BLUE = 'DBEAFE';
const LAVENDER = 'EDE9FE';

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

function openedWorkbook(workbook: XLSX.WorkBook) {
  const buffer = serializeStyledWorkbook(workbook);
  const parts = xlsxParts(buffer);
  const styles = parseStyles(parts.get('xl/styles.xml') ?? '');
  const blue = new Set(fillXfIndexes(styles, BLUE));
  const lavender = new Set(fillXfIndexes(styles, LAVENDER));
  return {
    buffer,
    parts,
    styles,
    blue,
    lavender,
    groupStyles: new Set([...blue, ...lavender]),
    read: XLSX.read(buffer, { type: 'buffer', cellStyles: true }),
  };
}

function cellsOf(parts: Map<string, string>, sheetName: string): SheetCell[] {
  return parseCells(worksheetXml(parts, sheetName));
}

function rowCells(cells: SheetCell[], row: number): SheetCell[] {
  return cells.filter((cell) => cell.row === row).sort((left, right) => left.column - right.column);
}

function fillId(styles: ParsedStyles, cell: SheetCell): number {
  expect(cell.style).toEqual(expect.any(Number));
  return styles.xfs[cell.style as number].fillId;
}

function expectGroup(styles: ParsedStyles, cells: SheetCell[], row: number, columns: number, scoreColumn: number, rgb: string): number {
  const rowSlice = rowCells(cells, row);
  expect(rowSlice.map((cell) => cell.column)).toEqual(Array.from({ length: columns }, (_, index) => index));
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
    if (cell.column === scoreColumn) {
      expect(xf.horizontal).toBe('center');
      expect(cell.type).toBeNull();
    } else {
      expect(xf.horizontal).toBeNull();
    }
  }
  return fillIds[0];
}

function expectHeaderGrid(styles: ParsedStyles, cells: SheetCell[], row: number, columns: number) {
  const rowSlice = rowCells(cells, row);
  expect(rowSlice.map((cell) => cell.column)).toEqual(Array.from({ length: columns }, (_, index) => index));
  for (const cell of rowSlice) {
    const xf = styles.xfs[cell.style as number];
    expect(isThinGreyBorder(styles, xf.borderId)).toBe(true);
    expect(styles.fillRgb[xf.fillId] ?? '').toBe('');
    expect(xf.horizontal).toBeNull();
  }
}

function expectPlain(cells: SheetCell[], row: number, groupStyles: Set<number>) {
  const rowSlice = rowCells(cells, row);
  expect(rowSlice.length).toBeGreaterThan(0);
  for (const cell of rowSlice) expect(groupStyles.has(cell.style ?? -1)).toBe(false);
}

describe('manager dimension group fills', () => {
  it('alternates serialized fills by team id and leaves the other sheets uncoloured', () => {
    const teams = [
      {
        ...team('alpha', 'Alpha Squad', 2),
        dimensions: [
          { dimensionId: 'mission', avgScore: 2, responseCount: 4 },
          { dimensionId: 'speed', avgScore: 3, responseCount: 4 },
        ],
      },
      {
        ...team('other', 'Alpha Squad', 1),
        dimensions: [{ dimensionId: 'mission', avgScore: 1, responseCount: 1 }],
      },
      team('quiet', 'Quiet', null),
    ];
    const workbook = buildManagerWorkbook(teams, '2026 H1', []);
    const before = XLSX.utils.sheet_to_json(workbook.Sheets['Dimension Breakdown'], { header: 1, raw: true, defval: '' });
    const opened = openedWorkbook(workbook);
    const cells = cellsOf(opened.parts, 'Dimension Breakdown');
    const sheetXml = worksheetXml(opened.parts, 'Dimension Breakdown');

    expect(sheetXml).toMatch(/<dimension ref="[A-Z]+\d+:[A-Z]+\d+"/);
    expect(Math.max(...cells.map((cell) => cell.column))).toBe(4);
    expect(opened.styles.fillRgb).toContain(BLUE);
    expect(opened.styles.fillRgb).toContain(LAVENDER);
    for (const index of opened.groupStyles) {
      const xf = opened.styles.xfs[index];
      expect(xf.numFmtId).toBe(0);
      expect(isThinGreyBorder(opened.styles, xf.borderId)).toBe(true);
      expect(opened.styles.fontRgb[xf.fontId]).toBe('1F2937');
    }

    const scoreColumn = rowCells(cells, 1).find((cell) => cell.value === 'Average Score')?.column;
    expect(scoreColumn).toEqual(expect.any(Number));
    expectHeaderGrid(opened.styles, cells, 1, 5);
    expectPlain(cells, 1, opened.groupStyles);
    const first = expectGroup(opened.styles, cells, 2, 5, scoreColumn as number, BLUE);
    expect(expectGroup(opened.styles, cells, 3, 5, scoreColumn as number, BLUE)).toBe(first);
    const second = expectGroup(opened.styles, cells, 4, 5, scoreColumn as number, LAVENDER);
    expect(second).not.toBe(first);
    expect(cells.some((cell) => cell.row > 4)).toBe(false);

    const score = cells.find((cell) => cell.row === 2 && cell.column === scoreColumn);
    expect(score?.type).toBeNull();
    expect(score?.value).toBe('2');
    expect(opened.styles.xfs[score?.style as number].horizontal).toBe('center');
    expect(opened.styles.xfs[score?.style as number].numFmtId).toBe(0);
    expect(sheetXml).not.toContain('alpha');
    expect(sheetXml).not.toContain('other');

    const readSheet = opened.read.Sheets['Dimension Breakdown'];
    expect((readSheet.A2 as XLSX.CellObject).s.fgColor.rgb).toBe(BLUE);
    expect((readSheet.A3 as XLSX.CellObject).s.fgColor.rgb).toBe(BLUE);
    expect((readSheet.A4 as XLSX.CellObject).s.fgColor.rgb).toBe(LAVENDER);
    expect((readSheet.A1 as XLSX.CellObject).s?.fgColor?.rgb).not.toBe(BLUE);
    expect(XLSX.utils.sheet_to_json(readSheet, { header: 1, raw: true, defval: '' })).toEqual(before);

    for (const name of ['Team Summary', 'Action Items']) {
      for (const cell of cellsOf(opened.parts, name)) {
        expect(opened.groupStyles.has(cell.style ?? -1)).toBe(false);
        if (cell.style != null) expect(isThinGreyBorder(opened.styles, opened.styles.xfs[cell.style].borderId)).toBe(false);
      }
      layoutMatches(workbook.Sheets[name], opened.read.Sheets[name]);
      expect(XLSX.utils.sheet_to_json(opened.read.Sheets[name], { header: 1, raw: true, defval: '' }))
        .toEqual(XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: true, defval: '' }));
    }
    layoutMatches(workbook.Sheets['Dimension Breakdown'], readSheet);
  });

  it('uses one fill for a single team and no group fill when no dimension rows exist', () => {
    const single = openedWorkbook(buildManagerWorkbook([{
      ...team('only', 'Only', 2),
      dimensions: [
        { dimensionId: 'mission', avgScore: 2, responseCount: 1 },
        { dimensionId: 'speed', avgScore: 1, responseCount: 1 },
      ],
    }], '2026 H1', []));
    const singleCells = cellsOf(single.parts, 'Dimension Breakdown');
    const singleScore = rowCells(singleCells, 1).find((cell) => cell.value === 'Average Score')?.column as number;
    expectHeaderGrid(single.styles, singleCells, 1, 5);
    const onlyFill = expectGroup(single.styles, singleCells, 2, 5, singleScore, BLUE);
    expect(expectGroup(single.styles, singleCells, 3, 5, singleScore, BLUE)).toBe(onlyFill);
    expect(single.lavender.size).toBe(0);
    expectPlain(singleCells, 1, single.groupStyles);

    const empty = openedWorkbook(buildManagerWorkbook([team('quiet', 'Quiet', null)], '2026 H1', []));
    expect(empty.parts.get('xl/styles.xml')).not.toContain(BLUE);
    expect(empty.parts.get('xl/styles.xml')).not.toContain(LAVENDER);
    const emptyCells = cellsOf(empty.parts, 'Dimension Breakdown');
    expect(emptyCells.some((cell) => cell.row > 1)).toBe(false);
    expectHeaderGrid(empty.styles, emptyCells, 1, 5);
  });
});
