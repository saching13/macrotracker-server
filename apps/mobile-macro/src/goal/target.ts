import { plan, units } from '@macrotracker/shared';
import type { WeightUnit } from '../ui/weight';

/*
 * A target weight as two wheels, whole and tenths, in the account's unit.
 * What's kept is always kg.
 */

type Unit = WeightUnit['unit'];

/** The whole numbers on the wheel: 30 to 250 kg, 66 to 550 lb. */
export const WHOLE: Record<Unit, { min: number; max: number }> = {
  kg: plan.TARGET_KG,
  lb: { min: 66, max: 550 },
};

/** Tenths of the unit, as the wheels show them: 74.03 kg is 740. */
export const toTenths = (kg: number, unit: Unit): number => Math.round(units.kgToDisplay(kg, unit) * 10);
export const fromTenths = (tenths: number, unit: Unit): number => units.displayToKg(tenths / 10, unit);

/** What's offered before a target is chosen: exactly what the wheels show, and always on them. */
export function offeredKg(type: plan.GoalType, trendKg: number, unit: Unit): number {
  const { min, max } = WHOLE[unit];
  const tenths = toTenths(plan.defaultTargetKg(type, trendKg), unit);
  return fromTenths(Math.max(min * 10, Math.min(max * 10, tenths)), unit);
}

/** Why there's no going on with this target, or null. */
export function targetError(
  type: plan.GoalType,
  targetKg: number,
  trendKg: number,
  w: WeightUnit,
): string | null {
  switch (plan.targetProblem(type, targetKg, trendKg)) {
    case 'out-of-range':
      return `Choose a target between ${WHOLE[w.unit].min} and ${WHOLE[w.unit].max} ${w.unit}.`;
    case 'wrong-way':
      return `To ${type} weight, choose a target ${type === 'lose' ? 'below' : 'above'} your trend weight, ${w.format(trendKg)}.`;
    default:
      return null;
  }
}
