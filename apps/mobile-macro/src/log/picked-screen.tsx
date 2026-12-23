import { HeaderActions, Page, Section } from '@macrotracker/native-ui';
import { useIsFocused, useRouter } from 'expo-router';
import { useEffect } from 'react';
import type { PickedItem } from '../data/types';
import { routes, useLogParams } from '../navigation/routes';
import { useEnergy } from '../ui/energy';
import { FoodRow } from '../ui/food-row';
import { servingText } from '../ui/format';
import { useBasketText } from './basket-bar';
import { LoggingTo } from './notes';
import { useLogBasket } from './basket';

const servingOfPicked = (i: PickedItem) =>
  i.serving_amount === null ? undefined : servingText(i.serving_amount, i.serving_label);

/** What's picked in Log Food, to change or remove. It closes when nothing is left. */
export function PickedScreen() {
  const router = useRouter();
  const log = useLogParams();
  const energy = useEnergy();
  const focused = useIsFocused();
  const { items, remove } = useLogBasket();
  const text = useBasketText(log);
  const close = () => router.dismissTo(routes.logFood(log));
  const empty = items.length === 0;
  useEffect(() => {
    if (empty && focused) router.dismissTo(routes.logFood(log));
    // Only when the last one goes.
  }, [empty, focused]);
  return (
    <>
      <HeaderActions actions={[{ label: 'Done', onPress: close }]} />
      <Page>
        <LoggingTo log={log} />
        {empty ? null : (
          <Section footer={text}>
            {items.map((i) => (
              <FoodRow
                key={i.key}
                title={i.name}
                subtitle={servingOfPicked(i)}
                value={energy.format(i.kcal)}
                unit={energy.unit}
                onPress={() =>
                  router.navigate(
                    i.kind === 'quick'
                      ? routes.quickAdd(log, undefined, i.key)
                      : routes.amount({ picked: i.key }, log),
                  )
                }
                onRemove={() => remove(i.key)}
              />
            ))}
          </Section>
        )}
      </Page>
    </>
  );
}
