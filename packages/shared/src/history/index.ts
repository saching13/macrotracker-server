// Daily history from another app's export, and what importing it would add.
// Pure: the caller unzips and decodes. fixtures/switch/history.json holds the
// Flutter app's results; test/history-golden.test.ts must reproduce them.
import { isPartialDay, WINDOW_DAYS } from '../engine/adaptive.js';
import { fromDay, toDay } from '../engine/local-date.js';
import { displayToKg, type UnitMass } from '../units.js';
import { parseCsv } from './csv.js';
import { type Cells, readSheets, WorkbookError } from './xlsx.js';
import { XmlError } from './xml.js';

/** A logged day's totals. */
export interface HistoryDay {
  /** `YYYY-MM-DD`; as it's in the file, so it may not be on the calendar. */
  date: string;
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
}

/** A day's average weigh-in, in the file's unit. */
export interface HistoryWeight {
  date: string;
  value: number;
}

/** What a file holds, by date. `planHistory` leaves out what can't be imported. */
export interface History {
  source: 'macrofactor' | 'myfitnesspal';
  days: HistoryDay[];
  weights: HistoryWeight[];
  /** Null when the file doesn't say: ask. */
  unit: UnitMass | null;
}

/** Why a file can't be read. The message is for the person. */
export class HistoryError extends Error {
  override name = 'HistoryError';
}

// ── Cells ──

const NUMBER = /^[+-]?(?:NaN|Infinity|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)$/i;

/** A number, with commas between thousands or not. One that's too large is infinite. */
function num(text: string | undefined): number | null {
  const t = text?.trim().replaceAll(',', '') ?? '';
  return NUMBER.test(t) ? Number(t) : null;
}

/** `2026-05-01`, `2026-05-01 08:00` or `05/01/2026` (US) as `YYYY-MM-DD`. */
function textDate(text: string | undefined): string | null {
  const t = text?.trim() ?? '';
  const iso = /^\d{4}-\d{2}-\d{2}/.exec(t);
  if (iso) return iso[0];
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  return us && `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}`;
}

/** Excel counts days from here. */
const EXCEL_EPOCH = toDay('1899-12-30');
const EXCEL_LAST = toDay('9999-12-31') - EXCEL_EPOCH;

/** An Excel date, or one as text. A number that's no date stays as it is, to be counted as left out. */
function excelDate(text: string | undefined): string | null {
  const n = num(text);
  if (n === null) return textDate(text);
  return n >= 0 && n < EXCEL_LAST + 1 ? fromDay(EXCEL_EPOCH + Math.floor(n)) : text!.trim();
}

/** Columns by their lower-case name. */
function header(cells: Cells): Map<string, number> {
  const columns = new Map<string, number>();
  cells.forEach((c, i) => columns.set((c ?? '').trim().toLowerCase(), i));
  return columns;
}

/** The first column whose name starts with `prefix`. */
function column(columns: ReadonlyMap<string, number>, prefix: string): number | null {
  for (const [name, i] of columns) if (name.startsWith(prefix)) return i;
  return null;
}

// ── Days ──

const byDate = (a: { date: string }, b: { date: string }) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

/** Sums a day's meals and averages its weigh-ins. */
class Days {
  private readonly totals = new Map<string, HistoryDay>();
  private readonly weighIns = new Map<string, number[]>();

  addMeal(date: string | null, meal: Omit<HistoryDay, 'date' | 'kcal'> & { kcal: number | null }): void {
    if (date === null || meal.kcal === null) return;
    const day = this.totals.get(date) ?? { date, kcal: 0, protein_g: 0, carb_g: 0, fat_g: 0 };
    this.totals.set(date, {
      date,
      kcal: day.kcal + meal.kcal,
      protein_g: day.protein_g + meal.protein_g,
      carb_g: day.carb_g + meal.carb_g,
      fat_g: day.fat_g + meal.fat_g,
    });
  }

  addWeighIn(date: string | null, value: number | null): void {
    if (date === null || value === null || value <= 0) return;
    const day = this.weighIns.get(date);
    if (day) day.push(value);
    else this.weighIns.set(date, [value]);
  }

  history(source: History['source'], unit: UnitMass | null): History {
    return {
      source,
      unit,
      // `!(… <= 0)`: a day that isn't a number stays, to be counted as left out.
      days: [...this.totals.values()].filter((d) => !(d.kcal <= 0)).sort(byDate),
      weights: [...this.weighIns]
        .map(([date, all]) => ({ date, value: all.reduce((a, b) => a + b) / all.length }))
        .sort(byDate),
    };
  }
}

// ── MacroFactor ──

/** The export's sheets "Calories & Macros" and "Scale Weight", from an .xlsx's XML parts by path. */
export function readSpreadsheet(files: ReadonlyMap<string, string>): History {
  const sheets = sheetsOf(files);
  const food = sheets.get('Calories & Macros');
  const scale = sheets.get('Scale Weight');
  if (!food && !scale) {
    throw new HistoryError(
      'This doesn’t look like a MacroFactor export (no "Calories & Macros" or "Scale Weight" sheet).',
    );
  }
  const days = new Days();
  if (food?.[0]) {
    const columns = header(food[0]);
    const required = (prefix: string) => {
      const i = column(columns, prefix);
      if (i === null) throw new HistoryError(`MacroFactor export is missing "${prefix}".`);
      return i;
    };
    const [date, kcal] = [required('date'), required('calories')];
    const [fat, carb, protein] = [required('fat'), required('carbs'), required('protein')];
    for (const row of food.slice(1)) {
      const calories = num(row[kcal]);
      if (calories !== null && calories <= 0) continue;
      days.addMeal(excelDate(row[date]), {
        kcal: calories,
        protein_g: num(row[protein]) ?? 0,
        carb_g: num(row[carb]) ?? 0,
        fat_g: num(row[fat]) ?? 0,
      });
    }
  }
  let unit: UnitMass | null = null;
  const weight = scale?.[0]?.findIndex((c) => c?.toLowerCase().startsWith('weight')) ?? -1;
  if (scale && weight >= 0) {
    const name = scale[0]![weight]!.toLowerCase();
    unit = name.includes('lb') ? 'lb' : name.includes('kg') ? 'kg' : null;
    for (const row of scale.slice(1)) days.addWeighIn(excelDate(row[0]), num(row[weight]));
  }
  return days.history('macrofactor', unit);
}

function sheetsOf(files: ReadonlyMap<string, string>): Map<string, Cells[]> {
  try {
    return readSheets(files);
  } catch (e) {
    if (e instanceof XmlError || e instanceof WorkbookError) {
      throw new HistoryError('That file isn’t a valid .xlsx.', { cause: e });
    }
    throw e;
  }
}

// ── MyFitnessPal ──

/** The export's Nutrition Summary (a row a meal) and Measurement Summary, by name. Its weights have no unit. */
export function readCsvs(files: ReadonlyMap<string, string>): History {
  const days = new Days();
  let recognized = false;
  for (const text of files.values()) {
    const [first, ...rows] = parseCsv(text);
    if (!first) continue;
    const columns = header(first);
    const date = column(columns, 'date');
    if (date === null) continue;
    const kcal = column(columns, 'calories');
    const weight = column(columns, 'weight');
    if (kcal !== null) {
      recognized = true;
      const protein = column(columns, 'protein');
      const carb = column(columns, 'carbohydrates');
      const fat = column(columns, 'fat (g)');
      const grams = (row: Cells, i: number | null) => (i === null ? null : num(row[i])) ?? 0;
      for (const row of rows) {
        days.addMeal(textDate(row[date]), {
          kcal: num(row[kcal]),
          protein_g: grams(row, protein),
          carb_g: grams(row, carb),
          fat_g: grams(row, fat),
        });
      }
    } else if (weight !== null) {
      recognized = true;
      for (const row of rows) days.addWeighIn(textDate(row[date]), num(row[weight]));
    }
  }
  if (!recognized) {
    throw new HistoryError(
      'This doesn’t look like a MyFitnessPal export (no Nutrition-Summary or Measurement-Summary file).',
    );
  }
  return days.history('myfitnesspal', null);
}

// ── Planning ──

/** What an import would add. */
export interface HistoryPlan {
  days: HistoryDay[];
  weights: { date: string; kg: number }[];
  /** Already logged or weighed here. */
  skippedDays: number;
  skippedWeights: number;
  /** Dates of the new days that look partly logged. */
  partial: string[];
  /** Days and weigh-ins with an impossible or future date, or a number the server would refuse. */
  leftOut: number;
}

function onCalendar(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && fromDay(toDay(date)) === date;
}

/** `have` is what the account has by date. `unit` is for a file that doesn't say its own. */
export function planHistory(
  h: History,
  unit: UnitMass,
  have: { intakes: Readonly<Record<string, number>>; weights: Readonly<Record<string, number>> },
  today: string,
): HistoryPlan {
  const possible = (date: string) => onCalendar(date) && date <= today;
  const okDays = h.days.filter(
    (d) => possible(d.date) && [d.kcal, d.protein_g, d.carb_g, d.fat_g].every(Number.isFinite),
  );
  const okWeights = h.weights.filter((w) => possible(w.date) && Number.isFinite(w.value));
  const days = okDays.filter((d) => have.intakes[d.date] === undefined).sort(byDate);
  const weights = okWeights.filter((w) => have.weights[w.date] === undefined);

  // Each new day against the complete days in the two weeks before it, here already or new.
  const complete = new Map([...Object.entries(have.intakes), ...days.map((d) => [d.date, d.kcal] as const)]);
  const partial: string[] = [];
  for (const { date, kcal } of days) {
    const day = toDay(date);
    const recent: number[] = [];
    for (let j = 1; j <= WINDOW_DAYS; j++) {
      const before = complete.get(fromDay(day - j));
      if (before !== undefined) recent.push(before);
    }
    if (isPartialDay(kcal, recent)) {
      partial.push(date);
      complete.delete(date);
    }
  }
  return {
    days,
    weights: weights.map((w) => ({ date: w.date, kg: displayToKg(w.value, h.unit ?? unit) })),
    skippedDays: okDays.length - days.length,
    skippedWeights: okWeights.length - weights.length,
    partial,
    leftOut: h.days.length - okDays.length + h.weights.length - okWeights.length,
  };
}
