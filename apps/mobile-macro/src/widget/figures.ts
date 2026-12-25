import type { DiaryDay } from '../data/types';
import { caloriesFigure, macroFigures } from '../diary/calories';

/** A day as the widget shows it: ready-made texts, the same as on the Diary's card. */
export interface WidgetDay {
  /** "950". */
  number: string;
  /** "kcal left". */
  words: string;
  /** "1,200 of 2,150"; null without targets. */
  detail: string | null;
  /** How full the bar is, 0 to 100; null without targets. */
  percent: number | null;
  /** Title and amount, such as "Protein" and "80 / 150 g". */
  macros: [title: string, amount: string][];
  /** All of it for TalkBack, whatever the widget has room for. */
  spoken: string;
}

export function widgetDay(day: Pick<DiaryDay, 'totals' | 'targets'>, unit: string): WidgetDay {
  const { number, words, detail, share } = caloriesFigure(day, 'left', unit);
  const macros = macroFigures(day);
  const calories = [`${number} ${words}`, detail].filter(Boolean).join(', ');
  return {
    number,
    words,
    detail,
    percent: share === null ? null : Math.round(share * 100),
    macros: macros.map((m) => [m.title, m.text]),
    spoken: [calories, ...macros.map((m) => m.label)].join('. '),
  };
}
