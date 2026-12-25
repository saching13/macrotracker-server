import DateTimePicker from '@expo/ui/community/datetime-picker';
import { ListRow, RowContent, useAppTheme } from '@macrotracker/native-ui';
import { useState } from 'react';
import { Platform } from 'react-native';
import { localDate } from '../time';
import { dateLabel } from './format';

/** Midday of a local date, clear of any clock change. */
const midday = (date: string) =>
  new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8)), 12);

/** A day up to today and the system's picker for it: in the row on iOS, a dialog on Android. */
export function DateRow({
  title = 'Date',
  date,
  today,
  from,
  onChange,
  testID,
}: {
  title?: string;
  date: string;
  today: string;
  /** The earliest day to choose. */
  from?: string;
  onChange: (date: string) => void;
  testID?: string;
}) {
  const { hex, scheme } = useAppTheme();
  const [open, setOpen] = useState(false);
  const shared = {
    testID,
    mode: 'date',
    value: midday(date),
    minimumDate: from === undefined ? undefined : midday(from),
    // A stored day after today, from another time zone, stays in reach, or the picker moves off it by itself.
    maximumDate: midday(date > today ? date : today),
    accentColor: hex.tint,
    themeVariant: scheme,
  } as const;
  // The picker can report the day it was just given, which nobody chose.
  const change = (to: Date) => {
    if (localDate(to) !== date) onChange(localDate(to));
  };
  if (Platform.OS === 'ios') {
    return (
      <RowContent
        title={title}
        control={<DateTimePicker {...shared} display="compact" onValueChange={(_, to) => change(to)} />}
      />
    );
  }
  return (
    <>
      <ListRow title={title} value={dateLabel(date, today)} testID={testID} onPress={() => setOpen(true)} />
      {open ? (
        <DateTimePicker
          {...shared}
          onValueChange={(_, to) => {
            setOpen(false);
            change(to);
          }}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
