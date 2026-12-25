import { AppText, ErrorText, ListRow, ProgressBar, Section } from '@macrotracker/native-ui';
import { type Photos, POSE_LABEL, usePhotos } from '@macrotracker/mobile-photos';
import type { PhotoPose } from '@macrotracker/shared';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { MacroData } from '../data/macro-data';
import { usePhotoState, usePhotoSync } from '../photos/provider';
import { copyPhotos, type PhotoPlan } from './photos';
import { MoveProblem } from './problem';
import { count, list, photoTitle, photosNotes, photosSummary, WHY_NOT_COPIED } from './words';

/* The photos' part of the move: how many there are, copying them, and which couldn't be. */

/** What was found out about the photos, or why it couldn't be. */
export type FoundPhotos = { plan: PhotoPlan } | { problem: MoveProblem };

export function PhotosSection({
  data,
  found,
  poses,
  onBusy,
}: {
  data: MacroData;
  found: FoundPhotos;
  /** The poses set as in the old app, if they were. */
  poses: readonly PhotoPose[] | null;
  onBusy: (busy: boolean) => void;
}) {
  const [plan, setPlan] = useState('plan' in found ? found.plan : null);
  const [problem, setProblem] = useState('problem' in found ? found.problem : null);
  const [copying, setCopying] = useState<{ done: number; of: number } | null>(null);
  const sync = usePhotoSync();
  const photos = usePhotos();
  const ready = usePhotoState() === 'ready';

  // Null once the screen is closed or the photos are another account's: copying stops after the photo it's at.
  const into = useRef<Photos | null>(null);
  useEffect(() => {
    into.current = ready ? photos : null;
    return () => void (into.current = null);
  }, [ready, photos]);

  const busy = useRef(false);
  const copy = async () => {
    if (!plan || busy.current) return; // a second tap before this is drawn again
    busy.current = true;
    onBusy(true);
    setProblem(null);
    const of = plan.toCopy.length;
    let now = plan;
    setCopying({ done: 0, of });
    try {
      await copyPhotos({
        data,
        plan,
        photos: () => into.current,
        onProgress: (next, done) => {
          now = next;
          setPlan(next);
          setCopying({ done, of });
        },
      });
      if (into.current) AccessibilityInfo.announceForAccessibility(photosSummary(now));
    } catch (e) {
      const p = e instanceof MoveProblem ? e : new MoveProblem('Something Went Wrong', 'Try again.');
      setProblem(p);
      if (into.current) AccessibilityInfo.announceForAccessibility(`${p.title}. ${p.message}`);
    } finally {
      busy.current = false;
      setCopying(null);
      onBusy(false);
    }
  };

  const notes = plan && !copying ? photosNotes(plan, sync) : [];
  if (poses) {
    notes.push(`New photos here offer ${list(poses.map((p) => POSE_LABEL[p]))}, as in the old app.`);
  }
  return (
    <>
      {plan ? (
        <Section
          title="Progress Photos"
          footer={
            copying
              ? 'Keep this screen open until it’s done.'
              : notes.length > 0
                ? notes.join('\n\n')
                : undefined
          }
        >
          <ListRow
            testID="move-photos"
            title="Photos"
            subtitle={
              copying
                ? `Copying ${Math.min(copying.done + 1, copying.of)} of ${copying.of}…`
                : photosSummary(plan)
            }
          />
          {copying ? (
            <View style={{ padding: 16 }}>
              <ProgressBar share={copying.done / copying.of} />
            </View>
          ) : plan.toCopy.length > 0 ? (
            <ListRow title="Copy Photos" tone="tint" testID="move-copy-photos" onPress={() => void copy()} />
          ) : null}
        </Section>
      ) : null}
      {problem ? (
        <View testID="move-photos-problem" style={{ gap: 4 }}>
          <AppText variant="headline" accessibilityRole="header" style={{ paddingHorizontal: 16 }}>
            {problem.title}
          </AppText>
          <ErrorText>{problem.message}</ErrorText>
        </View>
      ) : null}
      {plan && plan.notCopied.length > 0 ? (
        <Section
          title={`${count(plan.notCopied.length, 'Photo', 'Photos')} Not Copied`}
          footer="Keep the old app, and look at these there. If they show, close it, then choose the folder again."
        >
          {plan.notCopied.map(({ photo, reason }) => (
            <ListRow key={photo.id} title={photoTitle(photo)} subtitle={WHY_NOT_COPIED[reason]} />
          ))}
        </Section>
      ) : null}
    </>
  );
}
