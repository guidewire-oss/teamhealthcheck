import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildManagerWorkbook } from '@/lib/dashboard/manager-export';
import { ManagerSummaryTeam } from '@/lib/dashboard/manager-summary';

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
});
