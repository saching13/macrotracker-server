import { apple } from '@macrotracker/design-tokens';
import {
  AppText,
  ErrorText,
  FieldRow,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import type { WeightUnit } from '@macrotracker/shared';
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import { usePreventRemove } from 'expo-router';
import { useUnsavedChanges } from '../../navigation/unsaved';
import { useCloseLive } from '../../navigation/close-live';
import { RECORD_LABEL } from '../derive';
import { clock } from '../fields';
import type { FinishSummary, LiveWorkout } from '../live';
import { useLiveWorkout } from '../provider';
import type { Session } from '../types';
import { volumeLabel } from './summary';

/** What finishing records, then the workout's name and notes. Saving leaves its summary to the live screen. */
export function FinishScreen() {
  const { live, snap } = useLiveWorkout();
  const close = useCloseLive();
  // As it was when the sheet opened: the session goes while it's being saved.
  const [opened, setOpened] = useState<{ session: Session; summary: FinishSummary } | null>(null);
  const loaded = snap?.loaded ?? false;
  const session = snap?.session ?? null;
  useEffect(() => {
    if (!live || !loaded || opened) return;
    const summary = live.summary();
    if (session && summary) setOpened({ session, summary });
    else close();
  }, [live, loaded, opened, session, close]);
  if (!live || !snap || !opened) return <Loading />;
  return (
    <Form
      live={live}
      session={opened.session}
      summary={opened.summary}
      unit={snap.prefs.unit}
      onClose={close}
    />
  );
}

function Form({
  live,
  session,
  summary,
  unit,
  onClose,
}: {
  live: LiveWorkout;
  session: Session;
  summary: FinishSummary;
  unit: WeightUnit;
  onClose: () => void;
}) {
  const { colors, scheme } = useAppTheme();
  const [title, setTitle] = useState(session.workout.title);
  const [notes, setNotes] = useState(session.workout.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const undone = session.sets.filter((s) => s.completed_at === null).length;
  // A swipe closes the sheet too. Nothing closes it while it saves.
  const leave = useUnsavedChanges(
    !busy && (title !== session.workout.title || notes !== (session.workout.notes ?? '')),
  );
  usePreventRemove(busy, () => undefined);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!live.getSnapshot().session) {
        setError('This workout was already finished or discarded on another device.');
      } else if (await live.finish({ title, notes: notes.trim() || null })) {
        leave(onClose);
      } else setError(live.getSnapshot().error ?? 'Couldn’t save the workout.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  return (
    <>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', disabled: busy, onPress: onClose }]} />
      <HeaderActions
        actions={[{ label: 'Save', prominent: true, disabled: busy, onPress: () => void save() }]}
      />
      <Page>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Section
          footer={
            undone > 0
              ? undone === 1
                ? '1 set not done is left out.'
                : `${undone} sets not done are left out.`
              : undefined
          }
        >
          <ListRow title="Duration" value={clock(summary.durationS)} />
          <ListRow title="Volume" value={volumeLabel(summary.volumeKg, unit)} />
          <ListRow title="Sets" value={String(summary.sets)} />
        </Section>
        {summary.prs.length ? (
          <Section title="Records">
            {summary.prs.map((pr) => (
              <ListRow
                key={`${pr.exercise_id}-${pr.kind}`}
                title={pr.title}
                subtitle={RECORD_LABEL[pr.kind]}
              />
            ))}
          </Section>
        ) : null}
        <Section>
          <FieldRow title="Name" value={title} onChangeText={setTitle} maxLength={200} />
          <TextInput
            accessibilityLabel="Notes"
            value={notes}
            onChangeText={setNotes}
            placeholder="Notes"
            placeholderTextColor={colors.tertiaryLabel}
            keyboardAppearance={scheme}
            maxLength={4000}
            multiline
            style={[apple.text.body, styles.notes, { color: colors.label }]}
          />
        </Section>
        {summary.sets === 0 ? (
          <AppText variant="footnote" color="secondaryLabel" style={styles.hint}>
            No set is done yet, so the workout is saved without any.
          </AppText>
        ) : null}
      </Page>
    </>
  );
}

const styles = StyleSheet.create({
  notes: { minHeight: 110, paddingHorizontal: 16, paddingVertical: 14, textAlignVertical: 'top' },
  hint: { paddingHorizontal: 16 },
});
