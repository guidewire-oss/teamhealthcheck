import * as XLSX from 'xlsx';
import type { CellObject, WorkBook, WorkSheet } from 'xlsx';
import * as XLSXStyleNamespace from 'xlsx-js-style';

/**
 * Community xlsx 0.18.5 writes !cols and !rows but drops fills.
 * xlsx-js-style 1.2.0 is the download writer for these workbooks only.
 */
const GROUP_FILLS = ['DBEAFE', 'EDE9FE'] as const;
const GROUP_TEXT = '1F2937';
const TABLE_BORDER = 'CBD5E1';

export interface GroupSpan {
  /** Zero-based worksheet row. */
  row: number;
  /** Table width. Cells in this span, including blanks, receive the group fill. */
  columns: number;
  /** Stable group id. Never written into the worksheet. */
  key: string;
}

/** One exported table. `scoreColumn` comes from that table's header labels. */
export interface TableBand {
  headerRow: number;
  columns: number;
  scoreColumn: number;
}

type StyleWriter = {
  write: (workbook: WorkBook, options: { bookType: 'xlsx'; type: 'buffer' }) => Buffer | Uint8Array;
  writeFile: (workbook: WorkBook, filename: string) => void;
};

type CellStyle = Record<string, unknown>;

function styleWriter(): StyleWriter {
  const namespace = XLSXStyleNamespace as unknown as StyleWriter & { default?: StyleWriter };
  if (typeof namespace.write === 'function' && typeof namespace.writeFile === 'function') return namespace;
  if (namespace.default && typeof namespace.default.write === 'function' && typeof namespace.default.writeFile === 'function') {
    return namespace.default;
  }
  throw new Error('xlsx-js-style writer is unavailable');
}

function asBuffer(bytes: Buffer | Uint8Array): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
}

function isRecord(value: unknown): value is CellStyle {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function thinGreyBorder(): CellStyle {
  const edge = () => ({ style: 'thin', color: { rgb: TABLE_BORDER } });
  return { top: edge(), bottom: edge(), left: edge(), right: edge() };
}

/**
 * Copies the cell's current style and adds the table border, and horizontal
 * centring when requested. Each cell gets its own objects.
 */
function presentCell(current: unknown, options: { fill?: string; center: boolean }): CellStyle {
  const previous = isRecord(current) ? current : {};
  const next: CellStyle = { ...previous };
  if (options.fill) {
    const previousFont = isRecord(previous.font) ? previous.font : {};
    next.fill = { patternType: 'solid', fgColor: { rgb: options.fill } };
    next.font = { ...previousFont, color: { rgb: GROUP_TEXT } };
  }
  next.border = thinGreyBorder();
  if (options.center) {
    const previousAlignment = isRecord(previous.alignment) ? previous.alignment : {};
    next.alignment = { ...previousAlignment, horizontal: 'center' };
  }
  return next;
}

function writeCell(
  sheet: WorkSheet,
  row: number,
  column: number,
  options: { fill?: string; center: boolean },
): void {
  const address = XLSX.utils.encode_cell({ r: row, c: column });
  const existing = sheet[address] as CellObject | undefined;
  const style = presentCell(existing?.s, options);
  if (existing) existing.s = style;
  else sheet[address] = { t: 's', v: '', s: style };
}

function tableForRow(tables: readonly TableBand[], row: number): TableBand | undefined {
  let match: TableBand | undefined;
  for (const table of tables) {
    if (table.headerRow < row && (match == null || table.headerRow > match.headerRow)) match = table;
  }
  return match;
}

/**
 * Paints contiguous rows that share `key` with one fill and the next group
 * with the other. A gap, including a section heading or total, starts a new group.
 * Table headers and those group rows also receive a thin grey border. Numeric
 * score cells in `scoreColumn` are centred; labels in that header are not.
 */
export function applyAlternatingGroupFills(
  sheet: WorkSheet,
  spans: readonly GroupSpan[],
  tables: readonly TableBand[] = [],
): void {
  const ordered = [...spans].sort((left, right) => left.row - right.row);
  let colour = 0;
  let nextColour = 0;
  let currentKey: string | null = null;
  let previousRow = Number.NEGATIVE_INFINITY;
  for (const span of ordered) {
    if (span.columns < 1) continue;
    const sameGroup = span.row === previousRow + 1 && span.key === currentKey;
    if (!sameGroup) {
      colour = nextColour;
      nextColour = 1 - nextColour;
      currentKey = span.key;
    }
    previousRow = span.row;
    const table = tableForRow(tables, span.row);
    for (let column = 0; column < span.columns; column += 1) {
      writeCell(sheet, span.row, column, {
        fill: GROUP_FILLS[colour],
        center: table != null && table.scoreColumn === column,
      });
    }
  }
  for (const table of tables) {
    for (let column = 0; column < table.columns; column += 1) {
      writeCell(sheet, table.headerRow, column, { center: false });
    }
  }
}

/** Same writer the browser download uses, returning the xlsx bytes for tests. */
export function serializeStyledWorkbook(workbook: WorkBook): Buffer {
  return asBuffer(styleWriter().write(workbook, { bookType: 'xlsx', type: 'buffer' }));
}

export function downloadStyledWorkbook(workbook: WorkBook, filename: string): void {
  styleWriter().writeFile(workbook, filename);
}
