import { ErrorText, ListRow, Section } from '@macrotracker/native-ui';
import { useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { MacroData } from '../data/macro-data';
import { type Prefs, readPref, writePref } from '../prefs/prefs';
import { PermissionSection } from '../reminders/permission-section';
import { changeReminders, usePermission, useReminders } from '../reminders/settings';
import type { OldApp } from './old-app';
import { remindersText } from './words';

/** What's left once the data is over: the old app's reminders, and Apple Health. */
export function LastSteps({ data, old }: { data: MacroData; old: Pick<OldApp, 'reminders' | 'health'> }) {
  return (
    <>
      <OldReminders data={data} old={old.reminders} />
      {old.health.on ? (
        <Section title="Apple Health">
          <ListRow
            title="On in the Old App"
            subtitle="Leave it on there for now. This app doesn’t use Apple Health yet."
          />
        </Section>
      ) : null}
    </>
  );
}

function OldReminders({ data, old }: { data: MacroData; old: Prefs['reminders'] }) {
  const here = useReminders();
  const { permission, allow } = usePermission();
  const [refused, setRefused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const there = remindersText(old);
  if (!here) return null;
  const same = (!old.daily || (here.daily && here.time === old.time)) && (!old.checkIn || here.checkIn);

  const turnOn = async () => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      const allowed = await allow();
      setRefused(!allowed);
      if (!allowed) return;
      // What's on here already stays on.
      changeReminders(data, {
        ...(old.daily ? { daily: true, time: old.time } : {}),
        ...(old.checkIn ? { checkIn: true } : {}),
      });
      AccessibilityInfo.announceForAccessibility(`On in this app: ${there}`);
    } catch (e) {
      console.warn('move:', e instanceof Error ? e.message : e);
      setError(
        'The reminders couldn’t be saved. Check that this iPhone has some free space, then try again.',
      );
    } finally {
      busy.current = false;
    }
  };

  return (
    <>
      <Section
        title="Reminders"
        footer={
          there && same
            ? 'They’re on in this app too. Turn them off in the old app’s settings, or they come twice.'
            : undefined
        }
      >
        <ListRow testID="move-reminders" title="Reminders in the Old App" subtitle={there || 'None are on'} />
        {there && !same ? (
          <ListRow
            title="Use the Same Times"
            tone="tint"
            testID="move-use-reminders"
            onPress={() => void turnOn()}
          />
        ) : null}
      </Section>
      {there && (refused || same) ? (
        <PermissionSection permission={permission} onAllow={() => void allow()} />
      ) : null}
      <ErrorText>{error}</ErrorText>
    </>
  );
}

const MOST_IGNORED = 1000;

/** Keeps which weigh-ins in Apple Health to leave out, for when this app reads them. The latest, as the old app does. */
export function keepIgnoredImports(data: MacroData, ids: readonly string[]): void {
  const kept = readPref(data.db, 'health_ignored_imports') ?? [];
  const all = [...new Set([...kept, ...ids])].slice(-MOST_IGNORED);
  if (all.length === kept.length && all.every((id, i) => id === kept[i])) return;
  writePref(data.db, 'health_ignored_imports', all);
  data.changed(['prefs']);
}
