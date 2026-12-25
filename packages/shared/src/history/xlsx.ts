import { elementsIn, parseXml, type XmlElement } from './xml.js';

/** A row's cells as text, by column from 0. Columns without a cell are holes. */
export type Cells = (string | undefined)[];

/** Not a workbook, or one that points at parts it doesn't have. */
export class WorkbookError extends Error {
  override name = 'WorkbookError';
}

const textIn = (element: XmlElement) => [...elementsIn(element, 't')].map((t) => t.text).join('');

/** The most columns a sheet can have. */
const MAX_COLUMNS = 16_384;

/** `AB12` → 27; null without letters. */
function columnOf(ref: string | undefined): number | null {
  const letters = /[A-Z]+/.exec(ref ?? '')?.[0];
  if (!letters) return null;
  let column = 0;
  for (const c of letters) column = column * 26 + c.charCodeAt(0) - 64;
  return column - 1;
}

function cellText(cell: XmlElement, shared: readonly string[]): string | undefined {
  const type = cell.attributes.get('t');
  if (type === 'inlineStr') return textIn(cell);
  const value = cell.children.find((c) => c.name === 'v')?.text;
  if (type !== 's' || value === undefined) return value;
  const text = shared[Number(value)];
  if (text === undefined) throw new WorkbookError('a shared string is missing');
  return text;
}

function readRow(row: XmlElement, shared: readonly string[]): Cells {
  const cells: Cells = [];
  let column = -1;
  for (const cell of row.children) {
    if (cell.name !== 'c') continue;
    // A cell may leave out where it is: then it follows the one before.
    column = columnOf(cell.attributes.get('r')) ?? column + 1;
    if (column >= MAX_COLUMNS) throw new WorkbookError('a cell past the last column');
    cells[column] = cellText(cell, shared);
  }
  return cells;
}

/** An .xlsx's sheets by name, from its XML parts by path. Throws an XmlError or a WorkbookError. */
export function readSheets(files: ReadonlyMap<string, string>): Map<string, Cells[]> {
  const workbook = files.get('xl/workbook.xml');
  const relationships = files.get('xl/_rels/workbook.xml.rels');
  if (workbook === undefined || relationships === undefined) throw new WorkbookError('not a workbook');
  const strings = files.get('xl/sharedStrings.xml');
  const shared = strings === undefined ? [] : [...elementsIn(parseXml(strings), 'si')].map(textIn);
  const targets = new Map(
    [...elementsIn(parseXml(relationships), 'Relationship')].map((r) => [
      r.attributes.get('Id'),
      r.attributes.get('Target'),
    ]),
  );
  const sheets = new Map<string, Cells[]>();
  for (const sheet of elementsIn(parseXml(workbook), 'sheet')) {
    const name = sheet.attributes.get('name');
    const target = targets.get(sheet.attributes.get('id'));
    if (name === undefined || target === undefined) continue;
    const xml = files.get(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    if (xml === undefined) continue;
    const rows = [...elementsIn(parseXml(xml), 'row')].map((r) => readRow(r, shared));
    sheets.set(
      name,
      rows.filter((r) => r.length > 0),
    );
  }
  return sheets;
}
