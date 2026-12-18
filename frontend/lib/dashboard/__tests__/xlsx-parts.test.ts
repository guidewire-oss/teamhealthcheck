import { describe, expect, it } from 'vitest';
import { parseCells, type SheetCell } from './xlsx-parts';

function cell(
  row: number,
  column: number,
  style: number | null,
  type: string | null,
  value: string,
): SheetCell {
  return { row, column, style, type, value };
}

describe('parseCells self-closing worksheet cells', () => {
  it('keeps a blank self-closing cell separate from the following cell', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet>
  <sheetData>
    <row r="1"><c r="A1" s="1"/><c r="B1"><v>3</v></c></row>
  </sheetData>
</worksheet>`;

    expect(parseCells(xml)).toEqual([
      cell(1, 0, 1, null, ''),
      cell(1, 1, null, null, '3'),
    ]);
  });

  it('keeps consecutive self-closing cells, a trailing self-closing cell, and populated cells', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet>
  <sheetData>
    <row r="2"><c r="A2" s="4"/><c r="B2" s="5"/></row>
    <row r="3"><c r="A3" t="n" s="2"><v>1</v></c><c r="B3" t="s" s="8"><v>7</v></c><c r="C3" s="9"/></row>
  </sheetData>
</worksheet>`;

    expect(parseCells(xml)).toEqual([
      cell(2, 0, 4, null, ''),
      cell(2, 1, 5, null, ''),
      cell(3, 0, 2, 'n', '1'),
      cell(3, 1, 8, 's', '7'),
      cell(3, 2, 9, null, ''),
    ]);
  });
});
