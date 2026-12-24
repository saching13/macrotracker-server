import {
  closeOpenSwipe,
  type HeaderAction,
  ListRow,
  Section,
  useAppTheme,
  usePageBottomInset,
} from '@macrotracker/native-ui';
import { addDays } from '@macrotracker/shared';
import { Stack, useRouter, useSegments } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { type LayoutRectangle, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { useDiaryDay, useDiaryHours, useProfile, useTargets } from '../data/hooks';
import type { DiaryEntry } from '../data/types';
import { useDiaryDate } from '../log/diary-date';
import { routes } from '../navigation/routes';
import { SettingsButton } from '../navigation/settings-button';
import { DataNotice } from '../ui/data-notice';
import { useHour, useToday } from '../ui/today';
import { DayTotals } from './day-totals';
import { useEnergy } from '../ui/energy';
import { dayTitle, diaryHoursText, uses24Hours } from '../ui/format';
import { HourRows } from './hour-rows';
import { TargetsRow } from './targets-row';
import { timeline } from './timeline';
import { UNDO_ROOM, UndoBar } from './undo-bar';
import { useDeleteEntry } from './use-delete-entry';
import { WeekStrip } from './week-strip';

/** What the navigation bar and the tab bar cover of the screen, roughly. */
const COVERED = 120;

/** A day's food by the hour, under its week and its totals. */
export function DiaryScreen() {
  const { date, isToday, setDate, goToToday, logParams } = useDiaryDate();
  const today = useToday();
  const hour = useHour();
  const day = useDiaryDay(date);
  const hours = useDiaryHours();
  const unit = useProfile()?.unit_energy ?? 'kcal';
  const energy = useEnergy();
  const noTargets = useTargets(today) === null;
  const router = useRouter();
  const { colors } = useAppTheme();
  const bottom = usePageBottomInset();
  const { message, remove, undo } = useDeleteEntry();

  const rows = day ? timeline(day.entries, hours, isToday ? hour : null) : [];
  const h24 = uses24Hours();
  const follow = useFollowNow(isToday, hour);

  const menu: HeaderAction = {
    icon: 'calendar',
    label: 'Choose a Date',
    menu: [
      {
        key: 'today',
        title: 'Today',
        disabled: isToday,
        onPress: () => {
          goToToday();
          follow.start();
        },
      },
      { key: 'previous', title: 'Previous Week', onPress: () => setDate(addDays(date, -7)) },
      { key: 'next', title: 'Next Week', onPress: () => setDate(addDays(date, 7)) },
      {
        key: 'choose',
        title: 'Choose a Date…',
        section: 1,
        onPress: () => router.navigate('/diary-date'),
      },
    ],
  };

  // `navigate`, not `push`: a double tap opens one.
  const add = (h: number) => router.navigate(routes.logFood(logParams(`${String(h).padStart(2, '0')}:00`)));
  const open = ({ id, kind }: DiaryEntry) =>
    // A quick add has no amount: its numbers are typed.
    router.navigate(kind === 'quick' ? routes.quickAdd({}, id) : routes.amount({ entry: id }));

  return (
    <>
      <Stack.Screen options={{ title: dayTitle(date, today) }} />
      <SettingsButton before={[menu]} />
      {day ? (
        <View style={styles.screen}>
          <ScrollView
            {...follow.scrollProps}
            testID="diary"
            style={{ backgroundColor: colors.groupedBackground }}
            contentContainerStyle={[
              styles.content,
              { paddingBottom: bottom + 32 + (message ? UNDO_ROOM : 0) },
            ]}
            contentInsetAdjustmentBehavior="automatic"
          >
            <WeekStrip date={date} today={today} energy={energy} onSelect={setDate} />
            <Section>
              <DayTotals day={day} unit={unit} />
              {!day.targets && noTargets ? <TargetsRow /> : null}
            </Section>
            <View testID="hours" onLayout={(e) => follow.cardAt(e.nativeEvent.layout)}>
              <Section>
                {rows.map((row) => (
                  <View
                    key={row.hour}
                    testID={`row-${row.hour}`}
                    onLayout={(e) => follow.rowAt(row.hour, e.nativeEvent.layout)}
                  >
                    <HourRows
                      row={row}
                      isNow={isToday && row.hour === hour}
                      energy={energy}
                      h24={h24}
                      onAdd={add}
                      onOpen={open}
                      onDelete={remove}
                    />
                  </View>
                ))}
              </Section>
            </View>
            <Section>
              <ListRow
                title="Diary Hours"
                value={diaryHoursText(hours, h24)}
                onPress={() => router.navigate('/diary-hours')}
              />
            </Section>
          </ScrollView>
          {message ? <UndoBar message={message} onUndo={() => void undo()} /> : null}
        </View>
      ) : (
        <DataNotice />
      )}
    </>
  );
}

/**
 * Keeps the current hour in view from when the Diary opens on today until the
 * person scrolls or picks another day. Coming back from another tab is opening
 * it again; coming back from Log Food isn't.
 */
function useFollowNow(isToday: boolean, row: number) {
  const [root, tab] = useSegments() as string[];
  const elsewhere = root === '(tabs)' && tab !== '(diary)';
  const on = useRef(true);
  const scroll = useRef<ScrollViewInstance>(null);
  const seen = useRef({ offset: 0, height: 0, card: 0, rows: new Map<number, LayoutRectangle>() }).current;

  const place = useCallback(() => {
    const at = seen.rows.get(row);
    if (!on.current || !isToday || !at || seen.height === 0) return;
    const top = seen.card + at.y;
    const visible =
      top >= seen.offset + (seen.offset > 0 ? COVERED : 0) &&
      top + at.height <= seen.offset + seen.height - COVERED;
    if (visible) return;
    seen.offset = Math.max(1, top - seen.height * 0.4);
    scroll.current?.scrollTo({ y: seen.offset, animated: false });
  }, [isToday, row, seen]);

  useEffect(() => {
    if (elsewhere) on.current = true;
    else if (!isToday) on.current = false;
    place();
  }, [elsewhere, isToday, place]);

  const stop = () => {
    on.current = false;
  };
  return {
    start: () => {
      on.current = true;
      place();
    },
    cardAt: ({ y }: LayoutRectangle) => {
      seen.card = y;
      place();
    },
    rowAt: (hour: number, layout: LayoutRectangle) => {
      seen.rows.set(hour, layout);
      if (hour === row) place();
    },
    scrollProps: {
      ref: scroll,
      onLayout: (e: { nativeEvent: { layout: LayoutRectangle } }) => {
        seen.height = e.nativeEvent.layout.height;
        place();
      },
      scrollEventThrottle: 100,
      onScroll: (e: { nativeEvent: { contentOffset: { y: number } } }) => {
        seen.offset = e.nativeEvent.contentOffset.y;
      },
      onScrollBeginDrag: () => {
        stop();
        closeOpenSwipe();
      },
      // A tap on the status bar.
      onScrollToTop: stop,
    },
  };
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 18 },
});
