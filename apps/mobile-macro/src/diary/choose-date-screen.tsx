import DateTimePicker from '@expo/ui/community/datetime-picker';
import { HeaderActions, Page, Section, useAppTheme } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useDiaryDate } from '../log/diary-date';
import { localDate } from '../time';
import { useToday } from '../ui/today';
import { FIRST_DAY, lastDay } from './weeks';

/** Midday of a local date, clear of any clock change. */
const midday = (date: string) =>
  new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8)), 12);

/**
 * The system's calendar, to show any day in the Diary. Done goes there, not the
 * first change: the calendar's month and year wheel changes the day too, and
 * nothing tells that from a tap on a day.
 */
export function ChooseDateScreen() {
  const { date, setDate } = useDiaryDate();
  const [picked, setPicked] = useState(date);
  const today = useToday();
  const router = useRouter();
  const { hex } = useAppTheme();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/diary'));
  return (
    <Page>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: close }]} />
      <HeaderActions
        actions={[
          {
            label: 'Done',
            prominent: true,
            onPress: () => {
              setDate(picked);
              close();
            },
          },
        ]}
      />
      <Section>
        <View style={styles.calendar}>
          <DateTimePicker
            mode="date"
            display="inline"
            presentation="inline"
            value={midday(picked)}
            minimumDate={midday(FIRST_DAY)}
            maximumDate={midday(lastDay(today))}
            accentColor={hex.tint}
            onValueChange={(_, to) => setPicked(localDate(to))}
          />
        </View>
      </Section>
    </Page>
  );
}

const styles = StyleSheet.create({ calendar: { padding: 8 } });
