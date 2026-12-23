import DateTimePicker from '@expo/ui/community/datetime-picker';
import {
  ErrorText,
  FieldRow,
  HeaderActions,
  ListRow,
  Page,
  RowContent,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import { plan, units } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useWeights } from '../data/plan-hooks';
import { useActions } from '../data/provider';
import { messageOf } from '../log/logging';
import { Closable } from '../log/notes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { localDate } from '../time';
import { useAnnounce } from '../ui/announce';
import { DataNotice } from '../ui/data-notice';
import { dateLabel, formatNumber } from '../ui/format';
import { useToday } from '../ui/today';
import { useWeightUnit, type WeightUnit } from '../ui/weight';

export function LogWeightScreen() {
  const weights = useWeights();
  if (weights === null) {
    return (
      <Closable>
        <DataNotice />
      </Closable>
    );
  }
  return <Form weights={weights} />;
}

/** The limits as the person's unit has them: "Enter a weight between 44.1 and 1,102.3 lb." */
function rangeText(unit: WeightUnit['unit']): string {
  const { min, max } = plan.WEIGHT_KG;
  const limit = (kg: number) => formatNumber(units.kgToDisplay(kg, unit), 1);
  return `Enter a weight between ${limit(min)} and ${limit(max)} ${unit}.`;
}

function Form({ weights }: { weights: readonly plan.WeightRow[] }) {
  const router = useRouter();
  const { logWeight } = useActions();
  const { scheme } = useAppTheme();
  const today = useToday();
  const now = useWeightUnit();
  // With the unit it was typed in, or 80 typed as kg would be saved as lb when that syncs in.
  const [typed, setTyped] = useState<{ text: string; w: WeightUnit } | null>(null);
  const w = typed?.w ?? now;
  // Null follows today, so a sheet left open past midnight logs to the new day.
  const [chosen, setChosen] = useState<string | null>(null);
  const date = chosen ?? today;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const leave = useUnsavedChanges(typed !== null && !busy);
  useAnnounce(error);

  const read = typed ? w.parse(typed.text) : null;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/body'));
  const save = async () => {
    // A second tap can come before the first one's change is drawn.
    if (!read?.ok || saving.current) return;
    const { min, max } = plan.WEIGHT_KG;
    if (read.value < min || read.value > max) {
      setError(rangeText(w.unit));
      return;
    }
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await logWeight({ kg: read.value, ...(chosen === null ? {} : { date: chosen }) });
      leave(close);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
      saving.current = false;
    }
  };

  return (
    <>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', disabled: busy, onPress: close }]} />
      <HeaderActions
        actions={[
          { label: 'Save', prominent: true, disabled: busy || !read?.ok, onPress: () => void save() },
        ]}
      />
      <Page>
        <Section
          footer={
            weights.some((r) => r.local_date === date)
              ? 'This day already has a weigh-in. All of them are kept, and the day counts as their average.'
              : undefined
          }
        >
          <FieldRow
            title={`Weight (${w.unit})`}
            value={typed?.text ?? ''}
            onChangeText={(text) => {
              setError(null);
              setTyped(text === '' ? null : { text, w });
            }}
            placeholder={w.number(weights[0]?.weight_kg ?? 0)}
            keyboardType="decimal-pad"
            keyboardAppearance={scheme}
            autoFocus
          />
          <DateRow
            date={date}
            today={today}
            onChange={(to) => {
              // The picker can report the day it was just given, which nobody chose.
              if (to === date) return;
              setError(null);
              setChosen(to);
            }}
          />
        </Section>
        <ErrorText>{error ?? (read && !read.ok ? read.reason : null)}</ErrorText>
      </Page>
    </>
  );
}

/** Midday of a local date, clear of any clock change. */
const midday = (date: string) =>
  new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8)), 12);

/** The system's date picker: in the row on iOS, a dialog on Android. */
function DateRow({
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
        accessory={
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
