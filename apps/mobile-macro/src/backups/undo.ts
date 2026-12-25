import type { HeldWork, SyncDb, Tx } from '@macrotracker/mobile-core/sync';
import { backup } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { deletePref, readPref, writePref } from '../prefs/prefs';

/*
 * The account as it was before the last import, for Undo Last Import: one
 * file in this app's own folder, which Files doesn't show. The one that counts
 * is named in the settings (`undo_import`), written in the import's own
 * transaction, so a file and an import always belong together. Every other
 * file there is left over, and is deleted (`sweepFiles`).
 */

export interface UndoCopy {
  file: string;
  /** ISO time: what it goes back to. */
  at: string;
}

const copies = () => new Directory(Paths.document, 'undo-import');
/** Files on their way to the share sheet (export.ts), which deletes them; one left is deleted at the next start. */
export const outgoing = () => new Directory(Paths.cache, 'backups');

/** Saves `b` and reads it back; rejects unless all of it is there. It isn't offered until it's noted. */
export async function saveCopy(b: backup.Backup): Promise<UndoCopy> {
  const json = backup.backupJson(b);
  const dir = copies();
  if (!dir.exists) dir.create({ intermediates: true });
  const file = new File(dir, `${randomUUID()}.json`);
  file.create();
  await file.write(json);
  const saved = backup.readBackup(await file.text());
  for (const [table, rows] of Object.entries(b.tables)) {
    if (saved.tables[table]?.length !== rows.length) throw new Error('the copy is incomplete');
  }
  return { file: file.name, at: b.exported_at };
}

export const undoCopy = (db: Pick<SyncDb, 'select' | 'insert'>): UndoCopy | null =>
  readPref(db, 'undo_import');

/** Offers this copy from now on, instead of the one before. */
export const noteCopy = (tx: Tx, copy: UndoCopy): void => writePref(tx, 'undo_import', copy);

export async function readCopy({ file }: UndoCopy): Promise<backup.Backup> {
  return backup.readBackup(await new File(copies(), file).text());
}

/** Deletes copies nobody can go back to. Never throws: the next start tries again. */
export function sweepFiles(db: SyncDb): void {
  quietly(() => {
    const keep = undoCopy(db)?.file;
    const dir = copies();
    if (dir.exists) for (const f of dir.list()) if (f.name !== keep) f.delete();
  });
}

function quietly(work: () => void): void {
  try {
    work();
  } catch {
    // The error may name a file.
    console.warn('backups: a file couldn’t be deleted');
  }
}

/**
 * The app's database and unsynced work (src/sync/provider.tsx), with the copy
 * following them: it's forgotten in the transaction that clears the phone's
 * data, for a reset or another account, and its file goes right after.
 */
export function withUndoCopy({ open, held }: { open: () => Promise<SyncDb>; held: HeldWork }) {
  let diary: SyncDb | null = null;
  return {
    async open(): Promise<SyncDb> {
      diary = await open();
      sweepFiles(diary);
      quietly(() => {
        if (outgoing().exists) outgoing().delete();
      });
      return diary;
    },
    held: {
      ...held,
      clear: (tx: Tx) => {
        held.clear(tx);
        deletePref(tx, 'undo_import');
        // Once the transaction is over: if it's rolled back, the copy is still offered.
        void Promise.resolve().then(() => diary && sweepFiles(diary));
      },
    },
  };
}
