import DateTimePicker from '@expo/ui/community/datetime-picker';
import { ListRow, RowContent, useAppTheme } from '@macrotracker/native-ui';
import { useState } from 'react';
import { Platform } from 'react-native';
import { localDate } from '../time';
import { dateLabel } from './format';

/** Midday of a local date, clear of any clock change. */
const midday = (date: string) =>
  new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8)), 12);

/** A day up to today, with the system's date picker: in the row on iOS, a dialog on Android. */
export function DateRow({
  date,
  today,
  onChange,
}: {
  date: string;
  today: string;
  onChange: (date: string) => void;
}) {
  const { hex, scheme } = useAppTheme();
  const [open, setOpen] = useState(false);
  const shared = {
    mode: 'date',
    value: midday(date),
    maximumDate: midday(today),
    accentColor: hex.tint,
    themeVariant: scheme,
  } as const;
  if (Platform.OS === 'ios') {
    return (
      <RowContent
        title="Date"
        control={
          <DateTimePicker {...shared} display="compact" onValueChange={(_, to) => onChange(localDate(to))} />
        }
      />
    );
  }
  return (
    <>
      <ListRow title="Date" value={dateLabel(date, today)} onPress={() => setOpen(true)} />
      {open ? (
        <DateTimePicker
          {...shared}
          onValueChange={(_, to) => {
            setOpen(false);
            onChange(localDate(to));
          }}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
