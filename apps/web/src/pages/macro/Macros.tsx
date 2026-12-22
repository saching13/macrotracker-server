import { grams } from '../../format';
import { energyText } from './shared';

interface MacroValues {
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
}

/** Eaten against target: calories, protein, carbs and fat, each with its color. */
export function Macros({
  totals,
  targets,
  energy,
}: {
  totals: MacroValues;
  targets: MacroValues | null;
  energy: string;
}) {
  const kcal = (x: number) => energyText(x, energy);
  const items = [
    { key: 'kcal', label: 'Calories', eaten: totals.kcal, target: targets?.kcal, show: kcal },
    { key: 'protein', label: 'Protein', eaten: totals.protein_g, target: targets?.protein_g, show: grams },
    { key: 'carb', label: 'Carbs', eaten: totals.carb_g, target: targets?.carb_g, show: grams },
    { key: 'fat', label: 'Fat', eaten: totals.fat_g, target: targets?.fat_g, show: grams },
  ];
  return (
    <div className="macros">
      {items.map((m) => (
        <div key={m.key} data-testid={`macro-${m.key}`}>
          <span className="caption">{m.label}</span>
          <span className="value">{m.show(m.eaten)}</span>
          {m.target != null && (
            <>
              <div
                className="meter"
                role="meter"
                aria-label={`${m.label} eaten of target`}
                aria-valuemin={0}
                aria-valuemax={Math.max(Math.round(m.target), Math.round(m.eaten))}
                aria-valuenow={Math.round(m.eaten)}
                aria-valuetext={`${m.show(m.eaten)} of ${m.show(m.target)}`}
              >
                <div
                  style={{
                    width: `${Math.min(100, (m.eaten / Math.max(m.target, 1)) * 100)}%`,
                    background: `var(--${m.key})`,
                  }}
                />
              </div>
              <span className="caption">of {m.show(m.target)}</span>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
