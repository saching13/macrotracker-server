import { ErrorText, ListRow, Page, Section } from '@macrotracker/native-ui';
import { FOOD_REGIONS_KEY, MAX_FOOD_REGIONS, foodRegionsValue } from '@macrotracker/shared';
import { useRef, useState } from 'react';
import { useActions } from '../data/provider';
import { DataNotice } from '../ui/data-notice';
import { offered, useFoodRegions } from './food-regions';

/** Settings › Food Regions: whose products an online search looks through. Each tap is saved at once. */
export function FoodRegionsScreen() {
  const regions = useFoodRegions();
  return regions === null ? <DataNotice /> : <Regions regions={regions} />;
}

function Regions({ regions }: { regions: readonly string[] }) {
  const { setMeta } = useActions();
  const [error, setError] = useState<string | null>(null);
  // What's listed stays in place while the choice changes.
  const [list] = useState(() => offered(regions));
  // The latest choice, for a second tap before the first is drawn.
  const latest = useRef(regions);
  latest.current = regions;
  const full = regions.length >= MAX_FOOD_REGIONS;

  const save = (codes: readonly string[]) => {
    const before = latest.current;
    latest.current = codes;
    setError(null);
    setMeta(FOOD_REGIONS_KEY, foodRegionsValue(codes)).catch((e: unknown) => {
      latest.current = before;
      setError(e instanceof Error ? e.message : String(e));
    });
  };
  const toggle = (code: string) => {
    const now = latest.current;
    if (now.includes(code)) save(now.filter((c) => c !== code));
    else if (now.length < MAX_FOOD_REGIONS) save([...now, code]);
  };

  return (
    <Page>
      <Section footer="Online search finds products sold in the countries you choose. Foods already on this phone, and barcodes, aren’t affected.">
        <ListRow title="Worldwide" selected={regions.length === 0} onPress={() => save([])} />
      </Section>
      <ErrorText>{error}</ErrorText>
      <Section
        title="Countries"
        footer={
          full
            ? `${MAX_FOOD_REGIONS} countries is the most. Remove one to add another.`
            : `Up to ${MAX_FOOD_REGIONS} countries.`
        }
      >
        {list.map(({ code, name }) => {
          const on = regions.includes(code);
          return (
            <ListRow
              key={code}
              title={name}
              selected={on}
              disabled={full && !on}
              onPress={() => toggle(code)}
            />
          );
        })}
      </Section>
    </Page>
  );
}
