import { describe, expect, it } from 'vitest';
import { history } from '../src/index.js';
import { parseXml, XmlError } from '../src/history/xml.js';

const NOTHING = { intakes: {}, weights: {} };
const csv = (...texts: string[]) => history.readCsvs(new Map(texts.map((t, i) => [`${i}.csv`, t])));

/** A workbook's parts: sheets of rows of cells (text as inline strings), or a sheet's own XML. */
function workbook(sheets: Record<string, (string | number)[][] | string>): Map<string, string> {
  const names = Object.keys(sheets);
  const cell = (v: string | number) =>
    typeof v === 'number' ? `<c><v>${v}</v></c>` : `<c t="inlineStr"><is><t>${v}</t></is></c>`;
  return new Map([
    [
      'xl/workbook.xml',
      `<workbook xmlns:r="r"><sheets>${names
        .map((n, i) => `<sheet name="${n.replace('&', '&amp;')}" sheetId="${i}" r:id="r${i}"/>`)
        .join('')}</sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `<Relationships>${names.map((_, i) => `<Relationship Id="r${i}" Target="s${i}.xml"/>`).join('')}</Relationships>`,
    ],
    ...Object.values(sheets).map((rows, i): [string, string] => [
      `xl/s${i}.xml`,
      typeof rows === 'string'
        ? rows
        : `<worksheet><sheetData>${rows.map((r) => `<row>${r.map(cell).join('')}</row>`).join('')}</sheetData></worksheet>`,
    ]),
  ]);
}
const FOOD = 'Calories & Macros';
const FOOD_HEAD = ['Date', 'Calories (kcal)', 'Fat (g)', 'Carbs (g)', 'Protein (g)'];

describe('planHistory, where it differs from the old app', () => {
  const plan = (text: string, today = '2026-06-30') => history.planHistory(csv(text), 'kg', NOTHING, today);

  it('leaves out and counts a date that isn’t on the calendar', () => {
    const p = plan('Date,Calories\n2026-02-30,2000\n02/29/2026,2000\n13/05/2026,2000\n2026-02-28,1900\n');
    expect(p.days.map((d) => d.date)).toEqual(['2026-02-28']);
    expect(p.leftOut).toBe(3);
    const w = plan('Date,Weight\n2026-00-10,80\n0000-01-01,80\n2024-02-29,81\n');
    expect(w.weights).toEqual([{ date: '2024-02-29', kg: 81 }]);
    expect(w.leftOut).toBe(2);
  });

  it('leaves out and counts an Excel date past the last year', () => {
    const h = history.readSpreadsheet(
      workbook({
        [FOOD]: [FOOD_HEAD, [1e300, 2000, 1, 1, 1], [9e6, 2000, 1, 1, 1], [46023, 2000, 1, 1, 1]],
      }),
    );
    const p = history.planHistory(h, 'kg', NOTHING, '2026-06-30');
    expect(p.days.map((d) => d.date)).toEqual(['2026-01-01']);
    expect(p.leftOut).toBe(2);
  });

  it('leaves out and counts a day after today', () => {
    const p = plan('Date,Calories\n2026-06-30,2000\n2026-07-01,2000\n');
    expect(p.days.map((d) => d.date)).toEqual(['2026-06-30']);
    expect(p.leftOut).toBe(1);
  });

  it('leaves out and counts a number the server would refuse', () => {
    const p = plan(
      'Date,Calories,Protein (g)\n2026-01-01,1e999,1\n2026-01-02,NaN,1\n2026-01-03,2000,Infinity\n2026-01-04,2000,1\n',
    );
    expect(p.days.map((d) => d.date)).toEqual(['2026-01-04']);
    expect(p.leftOut).toBe(3);
    const w = plan('Date,Weight\n2026-01-01,1e999\n2026-01-02,NaN\n2026-01-03,80\n');
    expect(w.weights.map((d) => d.date)).toEqual(['2026-01-03']);
    expect(w.leftOut).toBe(2);
  });

  it('uses the file’s own unit when it has one', () => {
    const h: history.History = {
      source: 'macrofactor',
      days: [],
      weights: [{ date: '2026-01-01', value: 80 }],
      unit: 'kg',
    };
    expect(history.planHistory(h, 'lb', NOTHING, '2026-06-30').weights[0]!.kg).toBe(80);
    expect(history.planHistory({ ...h, unit: null }, 'lb', NOTHING, '2026-06-30').weights[0]!.kg).toBeCloseTo(
      36.29,
      2,
    );
  });

  it('adds nothing the second time', () => {
    const h = csv('Date,Calories\n2026-01-01,2000\n', 'Date,Weight\n2026-01-01,80\n');
    const have = { intakes: { '2026-01-01': 2000 }, weights: { '2026-01-01': 80 } };
    expect(history.planHistory(h, 'kg', have, '2026-06-30')).toEqual({
      days: [],
      weights: [],
      skippedDays: 1,
      skippedWeights: 1,
      partial: [],
      leftOut: 0,
    });
  });
});

describe('readCsvs', () => {
  it('starts with a byte order mark, before a quote too', () => {
    expect(csv('\uFEFFDate,Calories\n2026-01-01,2000\n').days).toHaveLength(1);
    expect(csv('\uFEFF"Date","Calories"\n2026-01-01,2000\n').days).toHaveLength(1);
  });

  it('isn’t stopped by a name that isn’t UTF-8', () => {
    const h = csv('Date,Meal,Calories\n2026-01-01,Caf\uFFFD,300\n2026-01-01,D\uFFFDner,900\n');
    expect(h.days).toEqual([{ date: '2026-01-01', kcal: 1200, protein_g: 0, carb_g: 0, fat_g: 0 }]);
  });
});

describe('readSpreadsheet', () => {
  it('sums a day that’s listed twice', () => {
    const h = history.readSpreadsheet(
      workbook({ [FOOD]: [FOOD_HEAD, [46023, 1000, 1, 2, 3], [46023.5, 900, 1, 2, 3]] }),
    );
    expect(h.days).toEqual([{ date: '2026-01-01', kcal: 1900, protein_g: 6, carb_g: 4, fat_g: 2 }]);
  });

  it('asks for the unit when the header has none', () => {
    const unit = (head: string) =>
      history.readSpreadsheet(workbook({ 'Scale Weight': [['Date', head]] })).unit;
    expect([unit('Weight (kg)'), unit('Weight (lbs)'), unit('Weight')]).toEqual(['kg', 'lb', null]);
  });

  it('reads elements with a namespace prefix', () => {
    const h = history.readSpreadsheet(
      workbook({
        'Scale Weight':
          '<x:worksheet xmlns:x="m"><x:sheetData><x:row><x:c t="inlineStr"><x:is><x:t>Date</x:t></x:is></x:c>' +
          '<x:c t="inlineStr"><x:is><x:t>Weight (kg)</x:t></x:is></x:c></x:row>' +
          '<x:row><x:c><x:v>46023</x:v></x:c><x:c><x:v>80</x:v></x:c></x:row></x:sheetData></x:worksheet>',
      }),
    );
    expect(h.weights).toEqual([{ date: '2026-01-01', value: 80 }]);
  });

  it.each([
    ['a DOCTYPE', '<!DOCTYPE x [<!ENTITY a "b">]><worksheet/>'],
    ['XML cut short', '<worksheet><sheetData><row><c><v>46'],
    ['a cell past the last column', '<worksheet><row><c r="ZZZZZZ1"><v>1</v></c></row></worksheet>'],
    ['a shared string that isn’t there', '<worksheet><row><c t="s"><v>7</v></c></row></worksheet>'],
  ])('says it isn’t a valid file: %s', (_, xml) => {
    const read = () => history.readSpreadsheet(workbook({ 'Scale Weight': xml }));
    expect(read).toThrow(history.HistoryError);
    expect(read).toThrow('That file isn’t a valid .xlsx.');
  });

  it('reads 50,000 cells quickly', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => [30_000 + i, 2000, 70, 200, 150]);
    const parts = workbook({ [FOOD]: [FOOD_HEAD, ...rows] });
    const start = performance.now();
    expect(history.readSpreadsheet(parts).days).toHaveLength(10_000);
    // Well under a second; the limit only catches reading that grows with the square of the size.
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe('parseXml', () => {
  it('reads elements, attributes, namespaces, entities, CDATA and comments', () => {
    const root = parseXml(
      '\uFEFF<?xml version="1.0"?>\n<!-- a > b --><a:root xmlns:a="u" one=\'1 > "0"\' a:two="&lt;&#65;&#x42;&quot;">' +
        'x &amp; y<!-- <no/> --><![CDATA[ <raw> &amp; ]]><b/><c >&apos;&gt;</c ></a:root>\n<!-- end -->',
    );
    expect(root.name).toBe('root');
    expect([...root.attributes]).toEqual([
      ['one', '1 > "0"'],
      ['two', '<AB"'],
    ]);
    expect(root.text).toBe('x & y <raw> &amp; ');
    expect(root.children.map((c) => [c.name, c.text])).toEqual([
      ['b', ''],
      ['c', "'>"],
    ]);
  });

  it('keeps an entity it doesn’t know as it’s written', () => {
    expect(parseXml('<a>&nope; &#x110000; & b</a>').text).toBe('&nope; &#x110000; & b');
  });

  it.each([
    '<!DOCTYPE a><a/>',
    '',
    'hello',
    '<a>',
    '<a></b>',
    '<a/><b/>',
    '<a/>text',
    '</a>',
    '<a',
    '<a b></a>',
    '<a b="1></a>',
    '<a><!-- </a>',
    '<a><![CDATA[ </a>',
    '< a/>',
  ])('refuses %j', (xml) => {
    expect(() => parseXml(xml)).toThrow(XmlError);
  });
});
