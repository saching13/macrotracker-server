import { type PhotoFiles, orphanFiles } from './files';
import type { PhotoUploads } from './uploads';

/*
 * Forgetting images no photo row names any more (the photo was deleted, here
 * or on another device): their queued uploads, then their local files.
 *
 * It runs whenever the rows change, alongside new photos being added, so
 * nothing is decided from a stale read: the queue is pruned inside its own
 * change (against the rows as they are then), and each file is checked
 * against the current rows, queue and the images being added right before
 * it goes, with nothing awaited in between.
 */

export interface PrunerOptions {
  uploads: PhotoUploads;
  files: PhotoFiles;
  /** The photo rows right now; null while they aren't read. */
  rows: () => readonly { blob_sha256: string }[] | null;
  /** Images being added (stored, their row not written or not queued yet). */
  adding: { has(sha256: string): boolean };
  onError?: (message: string) => void;
}

/** A pruner: `run()` prunes now, or once more after the run in progress. */
export function photoPruner(o: PrunerOptions): { run: () => Promise<void> } {
  let running: Promise<void> | null = null;
  let again = false;

  async function once(): Promise<void> {
    if (!o.rows()) return;
    await o.uploads.prune((sha) => {
      const rows = o.rows();
      return rows === null || o.adding.has(sha) || rows.some((r) => r.blob_sha256 === sha);
    });
    // Synchronous from here: nothing can be added or queued between the check and the removal.
    const rows = o.rows();
    if (!rows) return;
    for (const sha of orphanFiles(o.files.list(), rows, o.uploads.getSnapshot().queued)) {
      if (!o.adding.has(sha)) o.files.remove(sha);
    }
  }

  async function loop(): Promise<void> {
    do {
      again = false;
      try {
        await once();
      } catch (e) {
        o.onError?.(e instanceof Error ? e.message : 'pruning photos failed');
      }
    } while (again);
  }

  return {
    run() {
      if (running) {
        again = true;
        return running;
      }
      running = loop().finally(() => {
        running = null;
      });
      return running;
    },
  };
}
