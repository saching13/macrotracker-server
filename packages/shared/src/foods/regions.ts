/**
 * The countries whose products an online search covers. Port of the region
 * rules in the app's `foods_provider.dart`, `settings_screen.dart` and
 * `off_food_lookup_client.dart`.
 */

/** Countries offered in Settings, with Open Food Facts' tag for each. */
export const FOOD_REGIONS: readonly { code: string; name: string; tag: string }[] = [
  { code: 'in', name: 'India', tag: 'en:india' },
  { code: 'us', name: 'United States', tag: 'en:united-states' },
  { code: 'gb', name: 'United Kingdom', tag: 'en:united-kingdom' },
  { code: 'ca', name: 'Canada', tag: 'en:canada' },
  { code: 'au', name: 'Australia', tag: 'en:australia' },
  { code: 'nz', name: 'New Zealand', tag: 'en:new-zealand' },
  { code: 'ie', name: 'Ireland', tag: 'en:ireland' },
  { code: 'sg', name: 'Singapore', tag: 'en:singapore' },
  { code: 'ae', name: 'United Arab Emirates', tag: 'en:united-arab-emirates' },
  { code: 'de', name: 'Germany', tag: 'en:germany' },
  { code: 'fr', name: 'France', tag: 'en:france' },
  { code: 'es', name: 'Spain', tag: 'en:spain' },
  { code: 'it', name: 'Italy', tag: 'en:italy' },
  { code: 'nl', name: 'Netherlands', tag: 'en:netherlands' },
  { code: 'mx', name: 'Mexico', tag: 'en:mexico' },
  { code: 'br', name: 'Brazil', tag: 'en:brazil' },
  { code: 'jp', name: 'Japan', tag: 'en:japan' },
];

/** The most countries searched at once. */
export const MAX_FOOD_REGIONS = 3;

/** `app_meta` keys: the choice, and the one from before several were allowed. */
export const FOOD_REGIONS_KEY = 'food_regions';
export const LEGACY_FOOD_REGION_KEY = 'food_region';
const WORLD = 'world';

/** Two letters. Codes end up in web addresses, so nothing else gets through. */
export const isCountryCode = (code: string) => /^[a-z]{2}$/.test(code);

/**
 * The countries to search, from the two saved settings, or the phone's own
 * country (an ISO code, any case) when neither is set. Empty means worldwide.
 */
export function foodRegions(
  saved: string | null | undefined,
  legacy: string | null | undefined,
  phoneRegion: string | null | undefined,
): string[] {
  const value = saved ?? legacy;
  if (value === WORLD) return [];
  return (value || (phoneRegion ?? '').toLowerCase()).split(',').filter(isCountryCode);
}

/** The value to save under `FOOD_REGIONS_KEY`. */
export const foodRegionsValue = (codes: readonly string[]) => (codes.length === 0 ? WORLD : codes.join(','));

export const foodRegionName = (code: string) =>
  FOOD_REGIONS.find((r) => r.code === code)?.name ?? code.toUpperCase();
