import { AppText, ErrorText, ListRow, Page, Section } from '@macrotracker/native-ui';
import { engine, type plan } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { SyncNoticePage } from '../ui/sync-notice';
import type { PlanView } from '../data/plan';
import { useCheckInPreview, useCurrentWeek, useLikelyPartialDays, usePlan } from '../data/plan-hooks';
import { useActions } from '../data/provider';
import type { DayTargets, PartialDay } from '../data/types';
import { BarButtons, BarPage } from '../log/bar-page';
import { Closable } from '../log/notes';
import { routes } from '../navigation/routes';
import { useSyncStatus } from '../sync/provider';
import { DataNotice } from '../ui/data-notice';
import { useAnnounce } from '../ui/announce';
import { useToday } from '../ui/today';
import { weekChanges } from './changes';
import { LastWeek } from './last-week';
import { NewTargets } from './new-targets';
import { PartlyLogged } from './partly-logged';

/** The weekly check-in: the last seven days, and the targets they give, to accept or leave. */
export function CheckInScreen() {
  const plan = usePlan();
  const preview = useCheckInPreview();
  const week = useCurrentWeek();
  const partial = useLikelyPartialDays(engine.PARTIAL_LOOKBACK_DAYS);
  // What other phones logged counts too. A new `syncNow` is one that works, or for another account.
  const { syncNow } = useSyncStatus();
  useEffect(() => syncNow(), [syncNow]);

  if (!plan || preview === null || !week || !partial) {
    return (
      <Closable>
        <DataNotice />
      </Closable>
    );
  }
  if (!plan.synced) {
    return (
      <Closable>
        <SyncNoticePage />
      </Closable>
    );
  }
  if (!preview) {
    return (
      <Closable>
        <Missing plan={plan} />
      </Closable>
    );
  }
  return (
    <CheckIn
      preview={preview}
      week={week}
      partial={partial}
      manual={plan.program?.program_style === 'manual'}
    />
  );
}

interface Figures {
  preview: plan.CheckInPreview;
  week: readonly (DayTargets | null)[];
  partial: readonly PartialDay[];
  manual: boolean;
}

function CheckIn(live: Figures) {
  const today = useToday();
  const router = useRouter();
  const { completeCheckIn } = useActions();
  // From the tap on, as they were: once it's saved the new targets are the current ones, and the
  // sheet would say that nothing changes while it closes.
  const [accepted, setAccepted] = useState<Figures | null>(null);
  const [error, setError] = useState<string | null>(null);
  useAnnounce(error);
  const saving = useRef(false);
  const { preview, week, partial, manual } = accepted ?? live;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const accept = async () => {
    if (saving.current) return;
    saving.current = true;
    setAccepted(live);
    setError(null);
    try {
      await completeCheckIn();
      close();
    } catch (e) {
      saving.current = false;
      setAccepted(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const notNow = () => {
    if (saving.current) return;
    saving.current = true;
    close();
  };
  return (
    <BarPage
      bar={
        <>
          <ErrorText>{error}</ErrorText>
          <BarButtons
            buttons={[
              { title: 'Not Now', kind: 'tinted', disabled: accepted !== null, onPress: notNow },
              { title: 'Accept', disabled: accepted !== null, onPress: () => void accept() },
            ]}
          />
        </>
      }
    >
      <LastWeek preview={preview} />
      <PartlyLogged
        days={partial}
        today={today}
        expenditureKcal={preview.expenditureKcal}
        disabled={accepted !== null}
      />
      <NewTargets changes={weekChanges(week, preview.week)} today={today} manual={manual} />
    </BarPage>
  );
}

/** What a check-in still needs, and where to add it. */
function Missing({ plan }: { plan: PlanView }) {
  const router = useRouter();
  const [words, title, to] = !plan.profile
    ? (['Set up your plan first.', 'Set Up Your Plan', '/setup'] as const)
    : !plan.replay
      ? (['Log your weight first.', 'Log Weight', '/log-weight'] as const)
      : plan.goal
        ? (['Set a program first.', 'New Program', routes.program('new')] as const)
        : (['Set a goal first.', 'New Goal', routes.goal('new')] as const);
  return (
    <Page>
      <Section>
        <AppText style={{ paddingHorizontal: 16, paddingVertical: 12 }}>{words}</AppText>
        <ListRow title={title} tone="tint" onPress={() => router.navigate(to)} />
      </Section>
    </Page>
  );
}
