import { Wheels } from '@macrotracker/native-ui';
import { plan, units } from '@macrotracker/shared';

const { min, max } = plan.HEIGHT_CM;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const allowed = (feet: number, inches: number) => {
  const cm = units.feetInchesToCm(feet, inches);
  return cm >= min && cm <= max;
};
const FEET = range(0, 10).filter((ft) => range(0, 11).some((inch) => allowed(ft, inch)));

/** What another app stored outside the limits is an item too, or the wheel would show some other height. */
const items = (values: readonly number[], stored: number, unit: string) =>
  [...new Set([...values, stored])]
    .sort((a, b) => a - b)
    .map((v) => ({ value: String(v), label: `${v} ${unit}` }));

/** A height, in cm or in feet and inches. `cm` stays exactly as it is until a wheel is turned. */
export function HeightWheels({
  cm,
  unitMass,
  onChange,
}: {
  cm: number;
  unitMass: string;
  onChange: (cm: number) => void;
}) {
  if (!units.isImperial(unitMass)) {
    const shown = Math.round(cm);
    return (
      <Wheels
        columns={[
          {
            key: 'cm',
            label: 'Centimeters',
            items: items(range(min, max), shown, 'cm'),
            value: String(shown),
            onChange: (v) => onChange(Number(v)),
          },
        ]}
      />
    );
  }
  const [feet, inches] = units.cmToFeetInches(cm);
  const inchesOf = (ft: number) => range(0, 11).filter((inch) => allowed(ft, inch));
  /** At the ends of the range not every inch is allowed: the nearest one that is. */
  const change = (ft: number, wanted: number) => {
    const fit = inchesOf(ft);
    const inch = fit.length === 0 ? wanted : Math.min(Math.max(wanted, fit[0]!), fit.at(-1)!);
    onChange(units.feetInchesToCm(ft, inch));
  };
  return (
    <Wheels
      columns={[
        {
          key: 'ft',
          label: 'Feet',
          items: items(FEET, feet, 'ft'),
          value: String(feet),
          onChange: (v) => change(Number(v), inches),
        },
        {
          key: 'in',
          label: 'Inches',
          items: items(inchesOf(feet), inches, 'in'),
          value: String(inches),
          onChange: (v) => change(feet, Number(v)),
        },
      ]}
    />
  );
}
