import { describe, expect, it } from 'vitest';
import * as units from '../src/units.js';

describe('distance conversions', () => {
  it('meters ↔ kilometers', () => {
    expect(units.metersToKm(5000)).toBe(5);
    expect(units.kmToMeters(2.5)).toBe(2500);
  });

  it('meters ↔ miles (international mile)', () => {
    expect(units.metersToMiles(1609.344)).toBe(1);
    expect(units.milesToMeters(3.1)).toBeCloseTo(4988.9664, 6);
    expect(units.metersToMiles(units.milesToMeters(26.2))).toBeCloseTo(26.2, 10);
  });

  it('follows the distance unit, kilometers by default', () => {
    expect(units.metersToDisplayDistance(10_000, 'km')).toBe(10);
    expect(units.metersToDisplayDistance(10_000, 'mi')).toBeCloseTo(6.2137, 4);
    expect(units.displayDistanceToMeters(1, 'mi')).toBe(1609.344);
    expect(units.displayDistanceToMeters(1, 'km')).toBe(1000);
    expect(units.displayDistanceToMeters(1, 'anything')).toBe(1000);
    expect([units.distanceLabel('km'), units.distanceLabel('mi')]).toEqual(['km', 'mi']);
  });
});
