import { AppText, HBar } from '@macrotracker/native-ui';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { type DistributionRow, type Shade, percentText } from '../view';
import { BodyMap } from './body-map';

/** Front and back figures, shaded; `empty` says why when nothing is. */
export function BodyGraph({ shades, empty }: { shades: readonly Shade[]; empty: string }) {
  return (
    <View style={styles.graph}>
      <View style={styles.figures}>
        <BodyMap side="front" shades={shades} />
        <BodyMap side="back" shades={shades} />
      </View>
      {shades.length === 0 ? (
        <AppText variant="subheadline" color="secondaryLabel" style={styles.empty}>
          {empty}
        </AppText>
      ) : null}
    </View>
  );
}

/** Rows that aren't list rows (bars, a chart), inset like the rows around them. */
export function Block({ children }: { children: ReactNode }) {
  return <View style={styles.block}>{children}</View>;
}

/** Each muscle's share of sets, and under it the thin bar of the period before when there's one to compare. */
export function ShareBars({ rows, compare }: { rows: readonly DistributionRow[]; compare: boolean }) {
  const max = Math.max(0, ...rows.flatMap((r) => [r.current, r.previous]));
  const part = (share: number) => (max > 0 ? share / max : 0);
  return (
    <Block>
      {rows.map((r) => (
        <HBar
          key={r.muscle}
          label={r.label}
          fraction={part(r.current)}
          previous={compare ? part(r.previous) : undefined}
          text={
            compare ? `${percentText(r.current)} (was ${percentText(r.previous)})` : percentText(r.current)
          }
        />
      ))}
    </Block>
  );
}

const styles = StyleSheet.create({
  graph: { padding: 16, gap: 12 },
  figures: { flexDirection: 'row', justifyContent: 'space-evenly' },
  empty: { textAlign: 'center' },
  block: { paddingHorizontal: 16, paddingVertical: 8 },
});
