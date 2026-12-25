import { Compare, type ComparePreset } from '@macrotracker/mobile-photos';
import { capturePicture, releasePicture } from '@macrotracker/mobile-photos/share';
import { Section, SwitchRow } from '@macrotracker/native-ui';
import { addDays } from '@macrotracker/shared';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { useCompared } from '../../navigation/routes';
import { useToday } from '../../ui/today';
import { usePhotoRows } from '../provider';
import { ChangesSection } from './changes-section';
import { useDatesSheet } from './dates-sheet';
import { WithPhotos } from './photos-notice';
import { sharePicture } from './share';
import { useBodyNumbers } from './use-body-numbers';

/** The old app's, up to today. */
function presetsFor(today: string, goalStart: string | undefined): ComparePreset[] {
  return [
    { label: 'Last Week', from: addDays(today, -7) },
    { label: 'Last Month', from: addDays(today, -30), initial: true },
    { label: 'Last 3 Months', from: addDays(today, -91) },
    ...(goalStart !== undefined && goalStart < today ? [{ label: 'Since Goal Start', from: goalStart }] : []),
  ];
}

/** Two photos beside each other, and what changed between their days; the changes alone without photos. */
export function CompareScreen() {
  const { before, after } = useCompared();
  const rows = usePhotoRows();
  const today = useToday();
  const numbers = useBodyNumbers();
  const { choose, sheet } = useDatesSheet();
  // Off each time the screen opens: the picture leaves the phone.
  const [withChanges, setWithChanges] = useState(false);
  return (
    <>
      {/* Dragging the slider right would go back; a swipe from the edge still does. */}
      <Stack.Screen options={{ fullScreenGestureEnabled: false }} />
      <WithPhotos>
        <Compare
          rows={rows}
          today={today}
          before={before}
          after={after}
          caption={numbers.caption}
          presets={presetsFor(today, numbers.plan?.goal?.start_date)}
          chooseDates={choose}
          changes={(days, photos) => {
            const lines = photos ? numbers.lines(days) : [];
            return (
              <>
                <ChangesSection days={days} today={today} numbers={numbers} />
                {lines.length > 0 ? (
                  <Section title="Sharing" footer="Share makes one picture of both photos with their dates.">
                    <SwitchRow
                      title="Include Weight and Waist Change"
                      subtitle={lines.join('\n')}
                      value={withChanges}
                      onChange={setWithChanges}
                    />
                  </Section>
                ) : null}
              </>
            );
          }}
          onShare={(uri) => void sharePicture(uri)}
          capture={capturePicture}
          release={releasePicture}
          pictureLines={(days) => (withChanges ? numbers.lines(days) : [])}
        />
      </WithPhotos>
      {sheet}
    </>
  );
}
