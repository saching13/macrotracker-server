import type { Timers } from '../src/sync/engine.ts';

/** Timers that fire only when the test says so, on a clock the test moves. */
export class ManualClock implements Timers {
  t: number;
  private seq = 0;
  readonly pending = new Map<number, { at: number; fn: () => void }>();

  constructor(start = Date.parse('2026-12-01T08:00:00.000Z')) {
    this.t = start;
  }

  now = () => this.t;

  setTimeout(fn: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.pending.set(id, { at: this.t + ms, fn });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.pending.delete(handle as number);
  }

  /** Delays (ms from now) of the timers waiting. */
  delays(): number[] {
    return [...this.pending.values()].map((p) => p.at - this.t);
  }

  /** Moves the clock forward, firing the timers that come due, in order. */
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const due = [...this.pending.entries()]
        .filter(([, p]) => p.at <= end)
        .sort((a, b) => a[1].at - b[1].at);
      if (due.length === 0) break;
      const [id, p] = due[0]!;
      this.pending.delete(id);
      this.t = p.at;
      p.fn();
    }
    this.t = end;
  }
}

/** Lets queued promise callbacks (a sync a timer started) run to completion. */
export async function settle(rounds = 50): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise<void>((r) => setImmediate(r));
}
