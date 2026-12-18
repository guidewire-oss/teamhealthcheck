import { inflateRawSync } from 'zlib';

export interface BorderEdge {
  style: string;
  rgb: string;
}

export interface ParsedBorder {
  left: BorderEdge | null;
  right: BorderEdge | null;
  top: BorderEdge | null;
  bottom: BorderEdge | null;
}

export interface CellXf {
  fillId: number;
  fontId: number;
  numFmtId: number;
  borderId: number;
  horizontal: string | null;
}

export interface ParsedStyles {
  fillRgb: string[];
  fontRgb: string[];
  borders: ParsedBorder[];
  xfs: CellXf[];
}

export interface SheetCell {
  row: number;
  column: number;
  style: number | null;
  type: string | null;
  value: string;
}

function lastSix(rgb: string): string {
  return rgb.toUpperCase().slice(-6);
}

export function xlsxParts(buffer: Buffer): Map<string, string> {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('Workbook is not a zip archive');
  const count = buffer.readUInt16LE(eocd + 10);
  const cdOff = buffer.readUInt32LE(eocd + 16);
  if (cdOff === 0xffffffff) throw new Error('Unexpected ZIP64 workbook');
  const parts = new Map<string, string>();
  let cursor = cdOff;
  for (let index = 0; index < count; index += 1) {
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    const data = method === 0 ? compressed : inflateRawSync(compressed);
    parts.set(name, data.toString('utf8'));
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return parts;
}

export function worksheetXml(parts: Map<string, string>, sheetName: string): string {
  const workbook = parts.get('xl/workbook.xml') ?? '';
  const rels = parts.get('xl/_rels/workbook.xml.rels') ?? '';
  const sheet = [...workbook.matchAll(/<sheet\b([^>]*)>/g)]
    .map((match) => ({
      name: match[1].match(/\bname="([^"]+)"/)?.[1],
      id: match[1].match(/\br:id="([^"]+)"/)?.[1],
    }))
    .find((item) => item.name === sheetName);
  if (!sheet?.id) throw new Error(`Workbook is missing ${sheetName}`);
  const target = [...rels.matchAll(/<Relationship\b([^>]*)\/>/g)]
    .map((match) => ({
      id: match[1].match(/\bId="([^"]+)"/)?.[1],
      target: match[1].match(/\bTarget="([^"]+)"/)?.[1],
    }))
    .find((item) => item.id === sheet.id)?.target;
  if (!target) throw new Error(`Workbook is missing the ${sheetName} relationship`);
  const relative = target.replace(/^\//, '');
  const candidates = [relative, `xl/${relative}`, relative.replace(/^xl\//, '')];
  const xml = candidates.map((candidate) => parts.get(candidate)).find((value) => value != null);
  if (!xml) throw new Error(`Workbook is missing ${sheetName} (${target})`);
  return xml;
}

function block(xml: string, tag: string): string {
  return xml.match(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`))?.[0] ?? '';
}

function borderEdge(body: string, edge: string): BorderEdge | null {
  const tag = body.match(new RegExp(`<${edge}\\b([^>]*)(?:/>|>([\\s\\S]*?)</${edge}>)`));
  if (!tag) return null;
  const style = tag[1].match(/\bstyle="([^"]+)"/)?.[1] ?? '';
  const rgb = `${tag[1]} ${tag[2] ?? ''}`.match(/rgb="([0-9A-Fa-f]+)"/)?.[1] ?? '';
  if (!style) return null;
  return { style, rgb: lastSix(rgb) };
}

export function parseStyles(stylesXml: string): ParsedStyles {
  const fills = [...block(stylesXml, 'fills').matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map((match) => {
    const rgb = match[1].match(/fgColor rgb="([0-9A-Fa-f]+)"/);
    return rgb ? lastSix(rgb[1]) : '';
  });
  const fonts = [...block(stylesXml, 'fonts').matchAll(/<font>([\s\S]*?)<\/font>/g)].map((match) => {
    const rgb = match[1].match(/<color\b[^>]*rgb="([0-9A-Fa-f]+)"/);
    return rgb ? lastSix(rgb[1]) : '';
  });
  const borders = [...block(stylesXml, 'borders').matchAll(/<border\b([^>]*)(?:\/>|>([\s\S]*?)<\/border>)/g)].map((match) => {
    const body = match[2] ?? '';
    return {
      left: borderEdge(body, 'left'),
      right: borderEdge(body, 'right'),
      top: borderEdge(body, 'top'),
      bottom: borderEdge(body, 'bottom'),
    };
  });
  const xfs = [...block(stylesXml, 'cellXfs').matchAll(/<xf\b([^>/]*)(?:\/>|>([\s\S]*?)<\/xf>)/g)].map((match) => {
    const attrs = match[1];
    const inner = match[2] ?? '';
    const numberAttr = (name: string) => Number(attrs.match(new RegExp(`\\b${name}="(\\d+)"`))?.[1] ?? 0);
    const horizontal = inner.match(/<alignment\b[^>]*\bhorizontal="([^"]+)"/)?.[1]
      ?? attrs.match(/\bhorizontal="([^"]+)"/)?.[1]
      ?? null;
    return {
      fillId: numberAttr('fillId'),
      fontId: numberAttr('fontId'),
      numFmtId: numberAttr('numFmtId'),
      borderId: numberAttr('borderId'),
      horizontal,
    };
  });
  return { fillRgb: fills, fontRgb: fonts, borders, xfs };
}

export function isThinGreyBorder(styles: ParsedStyles, borderId: number): boolean {
  const border = styles.borders[borderId];
  if (!border) return false;
  return (['left', 'right', 'top', 'bottom'] as const).every((edge) => {
    const item = border[edge];
    return item?.style === 'thin' && item.rgb === 'CBD5E1';
  });
}

export function fillXfIndexes(styles: ParsedStyles, rgb: string): number[] {
  const wanted = lastSix(rgb);
  const fillIds = new Set(styles.fillRgb.map((value, index) => (value === wanted ? index : -1)).filter((index) => index >= 0));
  return styles.xfs.map((xf, index) => (fillIds.has(xf.fillId) ? index : -1)).filter((index) => index >= 0);
}

export function parseCells(sheetXml: string): SheetCell[] {
  // Attribute text must stop before "/>" so a blank self-closing cell is not merged with the next cell.
  return [...sheetXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((match) => {
    const attrs = match[1];
    const ref = attrs.match(/\br="([A-Z]+)(\d+)"/);
    const letters = ref?.[1] ?? 'A';
    let column = 0;
    for (const letter of letters) column = column * 26 + (letter.charCodeAt(0) - 64);
    const style = attrs.match(/\bs="(\d+)"/);
    const type = attrs.match(/\bt="([^"]+)"/);
    return {
      row: Number(ref?.[2] ?? 0),
      column: column - 1,
      style: style ? Number(style[1]) : null,
      type: type?.[1] ?? null,
      value: match[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '',
    };
  });
}
