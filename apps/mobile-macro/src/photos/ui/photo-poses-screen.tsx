import { POSE_LABEL } from '@macrotracker/mobile-photos';
import { ErrorText, Page, Section, SwitchRow } from '@macrotracker/native-ui';
import type { PhotoPose } from '@macrotracker/shared';
import { useRef, useState } from 'react';
import { usePhotoPoses } from '../../data/hooks';
import { useActions, useDataState } from '../../data/provider';
import { messageOf } from '../../log/logging';
import { DataNotice } from '../../ui/data-notice';
import { OFFERED_POSES } from '../poses';

/** Settings › Photo Poses: which poses new photos are offered. Each switch is saved at once. */
export function PhotoPosesScreen() {
  return useDataState() === 'ready' ? <Poses /> : <DataNotice />;
}

function Poses() {
  const poses = usePhotoPoses();
  const { setPhotoPoses } = useActions();
  const [error, setError] = useState<string | null>(null);
  // The latest choice, for a second switch before the first is drawn.
  const latest = useRef(poses);
  latest.current = poses;
  const change = (pose: PhotoPose, on: boolean) => {
    const before = latest.current;
    const next = on ? [...before, pose] : before.filter((p) => p !== pose);
    setError(null);
    setPhotoPoses(next).catch((e: unknown) => {
      latest.current = before;
      setError(messageOf(e));
    });
    if (next.length > 0) latest.current = next;
  };
  return (
    <Page>
      <ErrorText>{error}</ErrorText>
      <Section footer="The poses to choose from for a new photo on this phone. Photos you already have don’t change.">
        {OFFERED_POSES.map((pose) => (
          <SwitchRow
            key={pose}
            title={POSE_LABEL[pose]}
            value={poses.includes(pose)}
            onChange={(on) => change(pose, on)}
          />
        ))}
      </Section>
    </Page>
  );
}
