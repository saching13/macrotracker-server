import {
  ErrorText,
  FieldRow,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  PickerRow,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import { EQUIPMENT, EXERCISE_TYPES, MUSCLE_GROUPS } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { type NativeStackNavigationProp, Stack, useNavigation, useRouter } from 'expo-router';
import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from 'react';
import type { TextInput } from 'react-native';
import { useUnsavedChanges } from '../../navigation/unsaved';
import {
  type NewCustomExercise,
  customExerciseRow,
  exerciseWrite,
  hasSets,
  isCustom,
} from '../../workout/library';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import type { ExerciseRow } from '../../workout/types';
import { TYPE_NAME, equipmentName, muscleName } from '../labels';
import { currentPick, finishPick } from '../pick';

const TYPES = EXERCISE_TYPES.map((value) => ({ value, label: TYPE_NAME[value] }));
const EQUIPMENTS = EQUIPMENT.map((value) => ({ value, label: equipmentName(value) }));
const MUSCLES = MUSCLE_GROUPS.map((value) => ({ value, label: muscleName(value) }));

const FRESH: NewCustomExercise = {
  title: '',
  type: 'weight_reps',
  equipment: 'barbell',
  primary_muscle: 'chest',
};
const FIELDS = ['title', 'type', 'equipment', 'primary_muscle'] as const;

/**
 * Makes an exercise of your own (`id` is `new`) or edits one, as a sheet with
 * Cancel and Save. `pick`: it was opened from the picker, which the new
 * exercise answers.
 */
export function ExerciseEdit({ id, pick = false }: { id: string; pick?: boolean }) {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const adding = id === 'new';
  const stored = snap?.exercises.get(id);
  const own = stored && isCustom(stored) ? stored.own : null;
  // The form stays when its exercise is deleted on another phone, to say so.
  const [opened, setOpened] = useState(false);
  const ready = live && snap?.loaded ? { live, snap } : null;
  if (ready && own && !opened) setOpened(true);

  let body: ReactNode;
  if (ready && (adding || own || opened)) {
    body = <Form key={id} {...ready} stored={own} adding={adding} pick={pick} />;
  } else {
    body = (
      <>
        <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: () => router.back() }]} />
        <HeaderActions actions={[{ label: 'Save', prominent: true, disabled: true }]} />
        {ready ? (
          <Page>
            <Section>
              <ListRow
                title={
                  stored
                    ? 'This exercise is from the catalog. Only your own exercises can be edited.'
                    : 'This exercise isn’t on this phone. It was deleted, or hasn’t synced yet.'
                }
              />
            </Section>
          </Page>
        ) : (
          <Loading />
        )}
      </>
    );
  }
  return (
    <>
      <Stack.Screen options={{ title: adding ? 'New Exercise' : 'Edit Exercise' }} />
      {body}
    </>
  );
}

function Form({
  live,
  snap,
  stored,
  adding,
  pick,
}: {
  live: LiveWorkout;
  snap: LiveSnapshot;
  stored: ExerciseRow | null;
  adding: boolean;
  pick: boolean;
}) {
  const { scheme } = useAppTheme();
  const router = useRouter();
  // As it was when editing began: Save writes the difference.
  const [base] = useState<ExerciseRow | NewCustomExercise>(stored ?? FRESH);
  const [draft, setDraft] = useState<NewCustomExercise>(base);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Once the sheet is open: a keyboard coming up while it still moves leaves the page scrolled.
  const name = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, undefined>>>();
  useEffect(() => {
    if (!adding) return;
    const stop = navigation.addListener('transitionEnd', (e) => {
      stop();
      if (!e.data.closing) name.current?.focus();
    });
    return stop;
  }, [adding, navigation]);
  const change = (patch: Partial<NewCustomExercise>) => setDraft((d) => ({ ...d, ...patch }));

  const gone = !adding && stored === null;
  const leave = useUnsavedChanges(FIELDS.some((k) => draft[k] !== base[k]));
  const logged = (s: LiveSnapshot) =>
    'id' in base && hasSets(base.id, s.past, ...(s.session ? [s.session] : []));
  const locked = logged(snap);

  const save = async () => {
    const title = draft.title.trim();
    if (!title) return setError('Give the exercise a name.');
    setError(null);
    // The exercise as it is now: sync may have changed it, deleted it, or brought a set of it.
    const now = live.getSnapshot();
    const own = 'id' in base ? now.exercises.get(base.id)?.own : null;
    if (!adding && !own) return;
    const row = own ?? customExerciseRow(randomUUID(), draft);
    const next = { ...draft, title };
    const patch = Object.fromEntries(
      FIELDS.filter((k) => next[k] !== base[k] && !(k === 'type' && logged(now))).map((k) => [k, next[k]]),
    ) as Partial<ExerciseRow>;
    setSaving(true);
    try {
      await live.save(own && Object.keys(patch).length === 0 ? [] : [exerciseWrite(row, own ? patch : {})]);
    } catch (e) {
      setSaving(false);
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    leave(() => {
      if (!pick || !currentPick()) return router.back();
      // This sheet and the picker under it, at once.
      router.dismiss(2);
      finishPick(row.id);
    });
  };

  const problem = gone ? 'This exercise was deleted.' : error;
  return (
    <Page>
      <HeaderActions
        placement="left"
        actions={[{ label: 'Cancel', disabled: saving, onPress: () => router.back() }]}
      />
      <HeaderActions
        actions={[{ label: 'Save', prominent: true, disabled: saving || gone, onPress: () => void save() }]}
      />
      {problem ? <ErrorText>{problem}</ErrorText> : null}
      <Section>
        <FieldRow
          title="Name"
          value={draft.title}
          placeholder="Exercise Name"
          maxLength={200}
          ref={name}
          autoCapitalize="words"
          keyboardAppearance={scheme}
          onChangeText={(title) => change({ title })}
        />
      </Section>
      <Section
        footer={
          locked
            ? 'How it’s logged can’t change once you’ve logged a set: past sets would lose their numbers.'
            : undefined
        }
      >
        {locked && stored ? (
          <ListRow title="How It’s Logged" value={TYPE_NAME[stored.type]} />
        ) : (
          <PickerRow
            title="How It’s Logged"
            value={draft.type}
            choices={TYPES}
            onChange={(type) => change({ type })}
          />
        )}
        <PickerRow
          title="Equipment"
          value={draft.equipment}
          choices={EQUIPMENTS}
          onChange={(equipment) => change({ equipment })}
        />
        <PickerRow
          title="Main Muscle"
          value={draft.primary_muscle}
          choices={MUSCLES}
          onChange={(primary_muscle) => change({ primary_muscle })}
        />
      </Section>
    </Page>
  );
}
