import { ListRow, Section } from '@macrotracker/native-ui';
import { type Macros, NUTRIENTS, type Nutrients, foodMacros, sumMacros } from '@macrotracker/shared';
import type { Food } from '../data/types';
import { useEnergy } from '../ui/energy';
import { LABEL, OTHER_LABEL_FIELDS, type OtherLabelKey } from './food-form';
import { MACROS, nutrientText } from '../ui/format';

export interface Nutrition {
  macros: Macros;
  /** The rest of the label, as far as it's known. */
  label: Partial<Record<OtherLabelKey, number>>;
  nutrients: Nutrients;
  /** Something shown isn't known for every food, so there may be more of it. */
  partial: boolean;
}

/** The foods added up and divided by `servings`. One nutrient nobody lists is left out, not 0. */
export function addUp(items: readonly { food: Food; quantity: number }[], servings: number): Nutrition {
  const each = 1 / servings;
  const usable = items.filter((i) => i.food.serving_qty > 0);
  const total = sumMacros(usable.map((i) => foodMacros(i.food, i.quantity)));
  let partial = usable.length < items.length;
  const sum = (valueOf: (f: Food) => number | null | undefined): number | undefined => {
    let known = 0;
    let v = 0;
    for (const { food, quantity } of usable) {
      const per = valueOf(food);
      if (per === null || per === undefined) continue;
      known++;
      v += (per * quantity) / food.serving_qty;
    }
    if (known === 0) return undefined;
    if (known < items.length) partial = true;
    return v * each;
  };
  const label: Nutrition['label'] = {};
  for (const { key } of OTHER_LABEL_FIELDS) {
    const v = sum((f) => f[key as OtherLabelKey]);
    if (v !== undefined) label[key as OtherLabelKey] = v;
  }
  const nutrients: Nutrients = {};
  for (const { key } of NUTRIENTS) {
    const v = sum((f) => f.nutrients[key]);
    if (v !== undefined) nutrients[key] = v;
  }
  return {
    macros: {
      kcal: total.kcal * each,
      protein_g: total.protein_g * each,
      carb_g: total.carb_g * each,
      fat_g: total.fat_g * each,
    },
    label,
    nutrients,
    partial,
  };
}

/** Calories, protein, carbs and fat, a row each. */
export function MacroSection({ title, macros, footer }: { title: string; macros: Macros; footer?: string }) {
  const energy = useEnergy();
  return (
    <Section title={title} footer={footer}>
      <ListRow title="Calories" value={`${energy.format(macros.kcal)} ${energy.unit}`} />
      {MACROS.map(({ key, title: name }) => (
        <ListRow key={key} title={name} value={nutrientText(macros[key], 'g')} />
      ))}
    </Section>
  );
}

/** Everything else that's known: the rest of the label, minerals and vitamins. */
export function NutrientSections({ nutrition: n }: { nutrition: Nutrition }) {
  const label = LABEL.filter((l) => n.label[l.key as OtherLabelKey] !== undefined);
  const group = (g: 'mineral' | 'vitamin') =>
    NUTRIENTS.filter((x) => x.group === g && n.nutrients[x.key] !== undefined);
  const parts = [
    {
      title: 'Rest of the Label',
      rows: label.map((l) => ({ ...l, value: n.label[l.key as OtherLabelKey]! })),
    },
    { title: 'Minerals', rows: group('mineral').map((x) => ({ ...x, value: n.nutrients[x.key]! })) },
    { title: 'Vitamins', rows: group('vitamin').map((x) => ({ ...x, value: n.nutrients[x.key]! })) },
  ].filter((p) => p.rows.length > 0);
  return parts.map((p, i) => (
    <Section
      key={p.title}
      title={p.title}
      footer={
        n.partial && i === parts.length - 1
          ? 'Not every ingredient lists all of these, so there may be more.'
          : undefined
      }
    >
      {p.rows.map((r) => (
        <ListRow key={r.key} title={r.name} value={nutrientText(r.value, r.unit)} />
      ))}
    </Section>
  ));
}
