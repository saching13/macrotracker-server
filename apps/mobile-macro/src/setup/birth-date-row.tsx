import DateTimePicker from '@expo/ui/community/datetime-picker';
import { ListRow, RowContent, rowLabel, useAppTheme } from '@macrotracker/native-ui';
import { addDays, plan } from '@macrotracker/shared';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { localDate } from '../time';
import { fullDate } from '../ui/format';

/** Midday of a local date, clear of any clock change. */
const midday = (date: string) =>
  new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8)), 12);
const yearsBefore = (date: string, years: number) =>
  `${String(Number(date.slice(0, 4)) - years).padStart(4, '0')}${date.slice(4)}`;

/** Why a birth date can't be used. */
export const AGE_TEXT = `Enter an age between ${plan.AGE_YEARS.min} and ${plan.AGE_YEARS.max}.`;

/** A birth date and the system's picker for it: wheels under the row or a button in it on iOS, a dialog on Android. */
export function BirthDateRow({
  date,
  today,
  wheels = false,
  onChange,
}: {
  /** Null until one is chosen. */
  date: string | null;
  today: string;
  /** On iOS, wheels that are always open. */
  wheels?: boolean;
  onChange: (date: string) => void;
}) {
  const { hex, scheme } = useAppTheme();
  const [open, setOpen] = useState(false);
  // A stored date outside the limits must stay in reach, or the picker moves off it by itself.
  const youngest = yearsBefore(today, plan.AGE_YEARS.min);
  const oldest = addDays(yearsBefore(today, plan.AGE_YEARS.max + 1), 1);
  const shown = date ?? `${yearsBefore(today, 30).slice(0, 4)}-01-01`;
  const shared = {
    mode: 'date',
    value: midday(shown),
    minimumDate: midday(shown < oldest ? shown : oldest),
    maximumDate: midday(shown > youngest ? shown : youngest),
    accentColor: hex.tint,
    themeVariant: scheme,
  } as const;
  const value = date === null ? 'Not Set' : fullDate(date);
  if (Platform.OS === 'ios') {
    const picker = (
      <DateTimePicker
        {...shared}
        display={wheels ? 'spinner' : 'compact'}
        // The wheels are 320 points wide and start at the left.
        style={wheels ? { width: 320, alignSelf: 'center' } : undefined}
        onValueChange={(_, to) => {
          // It can report the day it was just given, which nobody chose.
          if (localDate(to) !== shown) onChange(localDate(to));
        }}
      />
    );
    if (!wheels) return <RowContent title="Birth Date" accessory={picker} />;
    return (
      <View>
        <View accessible accessibilityLabel={rowLabel('Birth Date', value)}>
          <RowContent title="Birth Date" value={value} />
        </View>
        {picker}
      </View>
    );
  }
  return (
    <>
      <ListRow title="Birth Date" value={value} onPress={() => setOpen(true)} />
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
