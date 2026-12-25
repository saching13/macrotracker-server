import {
  AppButton,
  ErrorText,
  FieldRow,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  Section,
  useAppTheme,
  confirm,
} from '@macrotracker/native-ui';
import { type Amount, type Macros, parseAmount, units } from '@macrotracker/shared';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useDiaryEntry } from '../data/hooks';
import { pickQuick } from '../data/pick';
import { useActions, useMacroData } from '../data/provider';
import type { DiaryEntry, PickedItem } from '../data/types';
import { OldHealthNote } from '../health/old-health';
import { useLogParams, useQuickAddOf } from '../navigation/routes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { DataNotice } from '../ui/data-notice';
import { type Energy, useEnergy } from '../ui/energy';
import { decimalSeparator, fieldText, formatDay, formatNumber, formatTime, MACROS } from '../ui/format';
import { BarButtons, BarPage } from './bar-page';
import { useLogBasket } from './basket';
import { useEntryTime } from './entry-time';
import { withinLimit } from './limit';
import { Closable, LoggingTo } from './notes';
import { messageOf, useLogging } from './logging';

type Key = keyof Macros;
type Texts = Record<Key, string>;
const EMPTY: Texts = { kcal: '', protein_g: '', carb_g: '', fat_g: '' };
const KEYS = Object.keys(EMPTY) as Key[];

/** Calories in what macros don't say: 4 a gram of protein and carbs, 9 of fat. */
const kcalOf = (m: Omit<Macros, 'kcal'>) => m.protein_g * 4 + m.carb_g * 4 + m.fat_g * 9;

const shownKcal = (kcal: number, energy: Energy) =>
  units.kcalToDisplay(kcal, energy.unit === 'kJ' ? 'kj' : 'kcal');
const textsOf = (m: Macros, energy: Energy): Texts => ({
  kcal: fieldText(shownKcal(m.kcal, energy)),
  protein_g: fieldText(m.protein_g),
  carb_g: fieldText(m.carb_g),
  fat_g: fieldText(m.fat_g),
});

/** 0 typed on purpose is fine here: food without fat. */
const readGrams = (text: string): Amount =>
  /^\s*0+([.,]0*)?\s*$/.test(text)
    ? { ok: true, value: 0 }
    : withinLimit(parseAmount(text, decimalSeparator));

type Read = { macros: Macros } | { errors: Partial<Record<Key, string>>; all?: string };

/** What's typed over what it starts with. An empty field counts as 0, but not if they all are; empty calories come from the macros. */
function read(typed: Partial<Texts>, start: Macros | null, energy: Energy): Read {
  const errors: Partial<Record<Key, string>> = {};
  const out: Macros = start ? { ...start } : { kcal: 0, protein_g: 0, carb_g: 0, fat_g: 0 };
  for (const key of KEYS) {
    const text = typed[key];
    // Left as it was, it stays exactly what it was, without the rounding shown.
    if (text === undefined) continue;
    out[key] = 0;
    if (text.trim() === '') continue;
    const n = readGrams(text);
    const r = key === 'kcal' && n.ok ? energy.parse(text) : n;
    if (r.ok) out[key] = r.value;
    else errors[key] = r.reason;
  }
  if (Object.keys(errors).length > 0) return { errors };
  if (typed.kcal !== undefined ? typed.kcal.trim() === '' : !start) out.kcal = kcalOf(out);
  if (Object.values(out).every((v) => v === 0)) return { errors: {}, all: 'Enter calories or a macro.' };
  return { macros: out };
}

/** Calories and macros by hand: to log, already picked, or in the diary. */
export function QuickAddScreen() {
  const { entry, picked } = useQuickAddOf();
  if (useMacroData() === null) {
    return (
      <Closable>
        <DataNotice />
      </Closable>
    );
  }
  if (entry) return <QuickEntry id={entry} />;
  return <QuickNew picked={picked} />;
}

/** `start` can change while it's open (from another device): the fields nobody typed in follow it. */
function useForm(start: Macros | null) {
  const now = useEnergy();
  // The unit it opened with, or 500 typed as kcal would be saved as kJ when that syncs in.
  const [energy] = useState(now);
  const base = start ? textsOf(start, energy) : EMPTY;
  const [typed, setTyped] = useState<Partial<Texts>>({});
  const [tried, setTried] = useState(false);
  const result = read(typed, start, energy);
  return {
    energy,
    texts: { ...base, ...typed },
    changed: Object.keys(typed).length > 0,
    errors: tried && 'errors' in result ? result : null,
    set: (key: Key, text: string) => {
      setTried(false);
      setTyped(({ [key]: _, ...rest }) => (text === base[key] ? rest : { ...rest, [key]: text }));
    },
    /** The macros, or null after showing what's wrong. */
    submit: (): Macros | null => {
      setTried(true);
      return 'macros' in result ? result.macros : null;
    },
  };
}
type Form = ReturnType<typeof useForm>;

function Fields({ form, autoFocus }: { form: Form; autoFocus: boolean }) {
  const { energy } = form;
  const { scheme } = useAppTheme();
  const field = (key: Key, title: string) => (
    <View key={key}>
      <FieldRow
        title={title}
        value={form.texts[key]}
        onChangeText={(t) => form.set(key, t)}
        keyboardType="decimal-pad"
        keyboardAppearance={scheme}
        placeholder="0"
        autoFocus={autoFocus && key === 'kcal'}
        selectTextOnFocus
      />
      {form.errors?.errors[key] ? (
        <View style={styles.fieldError}>
          <ErrorText>{form.errors.errors[key]}</ErrorText>
        </View>
      ) : null}
    </View>
  );
  const typed = MACROS.map(({ key }) => readGrams(form.texts[key]));
  const [protein_g, carb_g, fat_g] = typed.map((a) => (a.ok ? a.value : 0)) as [number, number, number];
  const fromMacros = kcalOf({ protein_g, carb_g, fat_g });
  const footer =
    form.texts.kcal.trim() === '' && fromMacros > 0
      ? `Left empty, calories are counted from the macros: ${formatNumber(shownKcal(fromMacros, energy))} ${energy.unit}.`
      : undefined;
  return (
    <>
      <Section footer={footer}>
        {field('kcal', `Calories (${energy.unit})`)}
        {MACROS.map((m) => field(m.key, `${m.title} (g)`))}
      </Section>
      {form.errors?.all ? <ErrorText>{form.errors.all}</ErrorText> : null}
    </>
  );
}

function QuickNew({ picked }: { picked?: string }) {
  const router = useRouter();
  const log = useLogParams();
  const basket = useLogBasket();
  const { logAll, addAnother, busy, error } = useLogging(log);
  const [item] = useState(() => basket.items.find((i) => i.key === picked) ?? null);
  const form = useForm(item);
  const [used, setUsed] = useState(false);
  const leave = useUnsavedChanges(form.changed && !used && !busy);
  const withItem = (use: (item: PickedItem) => void) => () => {
    const macros = form.submit();
    if (macros) use(pickQuick(macros));
  };
  return (
    <>
      <Stack.Screen options={{ title: 'Quick Add' }} />
      <HeaderActions placement="left" actions={[{ label: 'Cancel', disabled: busy, onPress: router.back }]} />
      <BarPage
        bar={
          <>
            <ErrorText>{error}</ErrorText>
            {item ? (
              <AppButton
                title="Update"
                disabled={used}
                onPress={withItem((next) => {
                  setUsed(true);
                  basket.replace(item.key, next);
                  leave(router.back);
                })}
              />
            ) : (
              <BarButtons
                buttons={[
                  {
                    title: 'Add Another',
                    kind: 'tinted',
                    disabled: busy || used,
                    onPress: withItem((next) => {
                      setUsed(true);
                      leave(() => addAnother(next));
                    }),
                  },
                  {
                    title: 'Log Food',
                    disabled: busy || used,
                    onPress: withItem((next) => void logAll([next])),
                  },
                ]}
              />
            )}
          </>
        }
      >
        <LoggingTo log={log} />
        <Fields form={form} autoFocus={!item} />
      </BarPage>
    </>
  );
}

function QuickEntry({ id }: { id: string }) {
  const entry = useDiaryEntry(id);
  const [opened] = useState(entry);
  const shown = entry ?? opened;
  if (shown === null) {
    return (
      <Closable>
        <Loading />
      </Closable>
    );
  }
  if (!shown) {
    return (
      <Closable>
        <Page>
          <ErrorText>This entry was deleted.</ErrorText>
        </Page>
      </Closable>
    );
  }
  return <QuickEntryForm entry={shown} />;
}

function QuickEntryForm({ entry }: { entry: DiaryEntry }) {
  const router = useRouter();
  const { updateEntry, deleteEntry } = useActions();
  const form = useForm(entry);
  const { time, picked, pick, picker } = useEntryTime(entry);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const leave = useUnsavedChanges(!busy && (form.changed || picked !== undefined));
  const run = async (act: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await act();
      leave(router.back);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const save = () => {
    if (!form.changed && picked === undefined) return router.back();
    const macros = form.changed ? form.submit() : null;
    if (form.changed && !macros) return;
    void run(async () => {
      const kept = await updateEntry(entry.id, {
        ...(picked === undefined ? {} : { time: picked }),
        ...(macros ? { macros } : {}),
      });
      if (!kept) throw new Error('This entry was deleted on another device.');
    });
  };
  const remove = async () => {
    const ok = await confirm({
      title: 'Delete From Diary?',
      message: `${entry.name}, ${formatTime(entry.time)}`,
      action: 'Delete',
      destructive: true,
    });
    if (ok) await run(() => deleteEntry(entry.id));
  };
  return (
    <>
      <Stack.Screen options={{ title: 'Quick Add' }} />
      <HeaderActions placement="left" actions={[{ label: 'Cancel', disabled: busy, onPress: router.back }]} />
      <BarPage
        bar={
          <>
            <ErrorText>{error}</ErrorText>
            <AppButton title="Save" disabled={busy} onPress={save} />
          </>
        }
      >
        <Fields form={form} autoFocus={false} />
        <Section>
          <ListRow title="Time" value={formatTime(time)} onPress={pick} />
          <ListRow title="Day" value={formatDay(entry.date)} />
        </Section>
        {form.changed || picked !== undefined ? <OldHealthNote entryId={entry.id} /> : null}
        <Section>
          <ListRow
            title="Delete From Diary"
            tone="destructive"
            disabled={busy}
            onPress={() => void remove()}
          />
        </Section>
      </BarPage>
      {picker}
    </>
  );
}

const styles = StyleSheet.create({ fieldError: { paddingBottom: 8 } });
