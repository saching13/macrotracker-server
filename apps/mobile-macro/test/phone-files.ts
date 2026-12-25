import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SqlValue } from 'sql.js';
import { loadSql, type OldAppDb } from './old-app';

/*
 * expo-file-system and expo-sqlite over this machine's real files, for tests
 * of what the move reads, copies and deletes. A test file mocks the two with
 * `fileSystem` and `sqlite`, and says what the picker answers with `phone`.
 */

const root = mkdtempSync(join(tmpdir(), 'move-'));
export const phone = {
  cache: join(root, 'cache'),
  documents: join(root, 'documents'),
  /** What the person picks: a folder, or an error the picker rejects with. */
  picks: null as string | Error | null,
  freeSpace: 10e9 as number | null,
  /** Runs before each file is copied (the old app writing meanwhile, an app being killed). */
  onCopy: (_name: string) => undefined as void,
  /** Runs before each file is read into memory. */
  onRead: (_name: string) => undefined as void,
  /** What ends up in a file that's written: the disk may be full (throw), or lose some of it. */
  onWrite: (_name: string, content: string | Uint8Array) => content,
  /** The copied databases opened, and what lay beside each. */
  opened: [] as { path: string; beside: string[] }[],
};
mkdirSync(phone.cache);
mkdirSync(phone.documents);

const pathOf = (p: string | Node) =>
  typeof p === 'string' ? decodeURIComponent(p.replace(/^file:\/\//, '')) : p.path;
abstract class Node {
  readonly path: string;
  constructor(...parts: (string | Node)[]) {
    this.path = join(...parts.map(pathOf));
  }
  get uri() {
    return `file://${encodeURI(this.path)}`;
  }
  get name() {
    return this.path.split('/').at(-1)!;
  }
  get exists() {
    return existsSync(this.path);
  }
  delete() {
    rmSync(this.path, { recursive: true });
  }
}
class File extends Node {
  get size() {
    return this.exists ? statSync(this.path).size : 0;
  }
  get modificationTime() {
    return statSync(this.path).mtimeMs;
  }
  async bytes() {
    phone.onRead(this.name);
    return new Uint8Array(readFileSync(this.path));
  }
  async text() {
    return Buffer.from(await this.bytes()).toString();
  }
  create() {
    if (this.exists) throw new Error('already there');
    writeFileSync(this.path, '');
  }
  async write(content: string | Uint8Array) {
    if (!this.exists) throw new Error('no such file');
    writeFileSync(this.path, phone.onWrite(this.name, content));
  }
  async copy(to: File) {
    phone.onCopy(this.name);
    if (to.exists) throw new Error('already there');
    cpSync(this.path, to.path);
  }
}
class Directory extends Node {
  list() {
    return readdirSync(this.path, { withFileTypes: true }).map((e) =>
      e.isDirectory() ? new Directory(this, e.name) : new File(this, e.name),
    );
  }
  create() {
    mkdirSync(this.path, { recursive: true });
  }
  static async pickDirectoryAsync() {
    if (typeof phone.picks === 'string') return new Directory(phone.picks);
    throw phone.picks ?? Object.assign(new Error('cancelled'), { code: 'ERR_FILE_PICKING_CANCELLED' });
  }
}
export const fileSystem = {
  File,
  Directory,
  Paths: {
    get cache() {
      return new Directory(phone.cache);
    },
    get document() {
      return new Directory(phone.documents);
    },
    get availableDiskSpace() {
      return phone.freeSpace;
    },
  },
};

/** Call `await loadSql()` first: opening is synchronous, as on the phone. */
let SQL: Awaited<ReturnType<typeof loadSql>>;
beforeAll(async () => void (SQL = await loadSql()));
export const sqlite = {
  openDatabaseSync(name: string, _options: object, directory: string) {
    const path = join(directory, name);
    phone.opened.push({ path, beside: readdirSync(directory).sort() });
    const db = new SQL.Database(readFileSync(path));
    const rows = (sql: string, params: SqlValue[]) => {
      const st = db.prepare(sql);
      st.bind(params);
      const names = st.getColumnNames();
      const all: SqlValue[][] = [];
      while (st.step()) all.push(st.get());
      st.free();
      return { all, objects: all.map((r) => Object.fromEntries(r.map((v, i) => [names[i]!, v]))) };
    };
    return {
      prepareSync: (sql: string) => ({
        executeSync: (p: SqlValue[]) => ({ getAllSync: () => rows(sql, p).objects }),
        executeForRawResultSync: (p: SqlValue[]) => ({ getAllSync: () => rows(sql, p).all }),
      }),
      closeSync: () => db.close(),
    };
  },
};

/** The old app's folder with this database and what else is there: `Documents`, as iOS names it. */
export function oldFolder(files: Record<string, Uint8Array | string>): string {
  const dir = join(mkdtempSync(join(root, 'container-')), 'Documents');
  mkdirSync(join(dir, 'progress_photos'), { recursive: true });
  for (const [name, bytes] of Object.entries(files)) {
    writeFileSync(join(dir, name), bytes);
  }
  return dir;
}
export const folderOf = (old: OldAppDb, more: Record<string, string> = {}) =>
  oldFolder({ 'macro_tracker.sqlite': old.bytes(), ...more });

/** Every file of a folder with its bytes and time, to see that nothing changed. */
export const contents = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .map((p) => [p, `${statSync(p).mtimeMs} ${readFileSync(p).toString('base64')}`]),
  );
/** What's left in this app's cache. */
export const leftovers = () => Object.keys(contents(phone.cache));
