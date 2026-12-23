import { type ReactNode, useState } from 'react';
import type { DiaryEntry } from '../data/types';
import { TimePicker } from './time-picker';

/**
 * The time of an open diary entry. It follows the entry, which another device
 * can change meanwhile, until someone picks another time here.
 */
export function useEntryTime(entry: DiaryEntry): {
  time: string;
  /** What was picked; undefined when that changes nothing. */
  picked: string | undefined;
  pick: () => void;
  /** The wheels, while they're open. */
  picker: ReactNode;
} {
  const [chosen, setChosen] = useState<string | null>(null);
  // What the wheels opened at: Done without turning them picks nothing.
  const [from, setFrom] = useState<string | null>(null);
  const time = chosen ?? entry.time;
  return {
    time,
    picked: chosen === null || chosen === entry.time ? undefined : chosen,
    pick: () => setFrom(time),
    picker:
      from === null ? null : (
        <TimePicker
          time={from}
          onChange={(t) => {
            if (t !== from) setChosen(t);
          }}
          onClose={() => setFrom(null)}
        />
      ),
  };
}
