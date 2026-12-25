import type { SessionState } from '@macrotracker/mobile-core';
import type { SyncDb } from '@macrotracker/mobile-core/sync';
import { randomUUID } from 'expo-crypto';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { type ImageState, PhotoCache } from './cache';
import { resizeForUpload } from './device';
import type { PhotoFiles, Sha256 } from './files';
import { deviceFiles, deviceSha256 } from './files.device';
import { deviceKv } from './kv';
import { type PhotoInput, deletePlan, editWrites } from './photos';
import { type Picked, type PipelineDeps, addImage, addPhoto } from './pipeline';
import { photoPruner } from './prune';
import { apiPhotoTransport } from './transport';
import type { PhotoRow, PhotoWrite } from './types';
import { PhotoUploads, type UploadsSnapshot } from './uploads';

/*
 * Progress photos for the screens: the upload queue and download cache for
 * the app's lifetime, on what the app gives them (`PhotoSource`) and its photo
 * files. Uploads and downloads use the signed-in session's API client (and
 * stop with it), and uploads hold while the source isn't `enabled`, and while
 * the local data isn't (yet) the signed-in account's.
 */

/** What an app gives the provider. Its functions are called as they were at the last render. */
export interface PhotoSource {
  /** The local database, which holds the upload queue (`device_kv`); null until it's open. */
  db: SyncDb | null;
  /** The photo rows right now; null until they're read. */
  rows: () => readonly PhotoRow[] | null;
  /** The same as of this render: a new array when they change. */
  list: readonly PhotoRow[] | null;
  /** Writes rows to the local store, which syncs them. */
  write: (writes: PhotoWrite[]) => Promise<void>;
  /** Whether a row is stored. Rejects when that can't be told. */
  exists: (id: string) => Promise<boolean>;
  /** The account the local data belongs to; null when it's nobody's yet. */
  owner: () => Promise<string | null>;
  /** Changes when a sync ended: the data may have become this account's. */
  syncTick: unknown;
  /** False holds uploads. */
  enabled: boolean;
}

export interface Photos {
  uploads: PhotoUploads;
  cache: PhotoCache;
  /** Resize → strip → hash → store → row → queue (pipeline.ts). */
  add: (picked: Picked, input: PhotoInput) => Promise<PhotoRow>;
  /**
   * Keeps an image as it is, but for its metadata: strip → hash → store → row
   * → queue. `id` for a photo that had one elsewhere: its row is replaced.
   */
  addImage: (image: Uint8Array, input: PhotoInput, id?: string) => Promise<PhotoRow>;
  edit: (row: PhotoRow, input: PhotoInput) => Promise<void>;
  /** The row's tombstone; the local file too unless another row names it. */
  remove: (id: string) => Promise<void>;
}

const Ctx = createContext<Photos | null>(null);

export interface PhotosProviderProps {
  children: ReactNode;
  source: PhotoSource;
  session: Pick<SessionState, 'signedIn' | 'api' | 'userId'>;
  /** Tests: memory files, node's sha256 and a fake re-encode. */
  files?: PhotoFiles;
  sha256?: Sha256;
  resize?: (uri: string) => Promise<Uint8Array>;
}

export function PhotosProvider({
  children,
  source,
  session: { signedIn, api, userId },
  files = deviceFiles,
  sha256 = deviceSha256,
  resize = resizeForUpload,
}: PhotosProviderProps) {
  const { db, list, syncTick, enabled } = source;
  // The uploads (made once per database) read and write through the latest source.
  const latest = useRef(source);
  useEffect(() => {
    latest.current = source;
  });
  // Images being added: not pruned until their row and upload are in.
  const [adding] = useState(() => new Map<string, number>());
  // Once, before anything is added.
  useState(() => {
    try {
      files.sweep?.();
    } catch {
      console.warn('photos: what’s left of unfinished images couldn’t be removed');
    }
  });
  const [parts, setParts] = useState<{
    uploads: PhotoUploads;
    cache: PhotoCache;
    prune: () => Promise<void>;
  } | null>(null);
  const [wired, setWired] = useState<object | null>(null);

  useEffect(() => {
    if (!db) return;
    const rows = () => latest.current.rows();
    const uploads = new PhotoUploads({
      kv: deviceKv(db),
      files,
      onError: (m) => console.warn('photo uploads:', m),
      named: (sha) => rows()?.some((r) => r.blob_sha256 === sha) ?? null,
      owner: () => latest.current.owner(),
    });
    const cache = new PhotoCache({
      files,
      sha256,
      reupload: (sha, type) => uploads.enqueue(sha, type),
      queued: (sha) => uploads.getSnapshot().queued.has(sha),
    });
    const pruner = photoPruner({
      uploads,
      files,
      rows,
      adding,
      onError: (m) => console.warn('photo pruning:', m),
    });
    uploads.load().catch((e: unknown) => console.warn('photo uploads:', e instanceof Error ? e.message : e));
    setParts({ uploads, cache, prune: pruner.run });
    return () => {
      uploads.stop();
      setParts(null);
      setWired(null);
    };
  }, [db, files, sha256, adding]);

  // A new session: uploads resume (the server may have photos on now). The
  // screens get the photos only once the transport is set (their effects run
  // before this one), so a first download isn't tried signed out.
  useEffect(() => {
    if (!parts) return;
    const transport = signedIn && api ? apiPhotoTransport(api) : null;
    parts.cache.setTransport(transport);
    parts.uploads.setTransport(transport, transport ? userId : null);
    if (transport) void parts.uploads.resume().catch(() => undefined);
    setWired({});
  }, [parts, signedIn, api, userId]);

  // A sync may have claimed the local data for this account (or reset it): uploads look again.
  useEffect(() => {
    parts?.uploads.kick();
  }, [parts, syncTick]);

  useEffect(() => {
    parts?.uploads.setEnabled(enabled);
  }, [parts, enabled]);

  // Whenever the rows change (read at start, edited, or synced): forget images
  // and uploads of photos deleted meanwhile, here or elsewhere.
  useEffect(() => {
    if (parts && list) void parts.prune();
  }, [parts, list]);

  const pipeline = useCallback((): PipelineDeps => {
    if (!parts) throw new Error('The local database is not open');
    // The source as it is now: the photo mustn't end up in another one's rows if that changes meanwhile.
    const into = latest.current;
    return {
      resize,
      sha256,
      files,
      write: (w) => into.write(w),
      enqueue: (sha, type) => parts.uploads.enqueue(sha, type),
      uuid: randomUUID,
      exists: (id) => into.exists(id),
      hold: (sha) => {
        adding.set(sha, (adding.get(sha) ?? 0) + 1);
        return () => {
          const n = (adding.get(sha) ?? 1) - 1;
          if (n > 0) adding.set(sha, n);
          else adding.delete(sha);
        };
      },
      onError: (m) => console.warn('photos:', m),
    };
  }, [parts, resize, sha256, files, adding]);

  const add = useCallback(
    async (picked: Picked, input: PhotoInput) => addPhoto(pipeline(), picked, input),
    [pipeline],
  );
  const keep = useCallback(
    async (image: Uint8Array, input: PhotoInput, id?: string) => addImage(pipeline(), image, input, id),
    [pipeline],
  );

  const edit = useCallback(async (row: PhotoRow, input: PhotoInput) => {
    await latest.current.write(editWrites(row, input));
  }, []);

  const remove = useCallback(
    async (id: string) => {
      const rows = latest.current.rows();
      if (!rows || !parts) throw new Error('The local database is not open');
      const { writes, orphaned } = deletePlan(rows, id);
      await latest.current.write(writes);
      // The same image being added again keeps its file.
      if (orphaned && !adding.has(orphaned)) {
        await parts.uploads.remove(orphaned);
        files.remove(orphaned);
      }
    },
    [parts, files, adding],
  );

  const value = useMemo(
    // `wired` is a new object per transport: the photo hooks run again with it.
    () =>
      parts && wired
        ? { uploads: parts.uploads, cache: parts.cache, add, addImage: keep, edit, remove, wired }
        : null,
    [parts, wired, add, keep, edit, remove],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Null until the local database is open. */
export function usePhotos(): Photos | null {
  return useContext(Ctx);
}

const NO_UPLOADS: UploadsSnapshot = {
  pending: 0,
  failed: [],
  paused: false,
  uploading: false,
  queued: new Set(),
};
const noop = () => () => undefined;

export function useUploads(): UploadsSnapshot {
  const p = useContext(Ctx);
  return useSyncExternalStore(p?.uploads.subscribe ?? noop, p?.uploads.getSnapshot ?? (() => NO_UPLOADS));
}

/**
 * A photo's image as a local file, downloading it when this phone doesn't
 * have it. `verify`: also check the server has this phone's copy (the
 * full-screen view), queueing it for upload again when it doesn't.
 */
export function usePhotoImage(
  row: Pick<PhotoRow, 'blob_sha256' | 'content_type'> | null,
  { verify = false }: { verify?: boolean } = {},
): ImageState {
  const p = useContext(Ctx);
  const sha = row?.blob_sha256 ?? null;
  const type = row?.content_type ?? 'image/jpeg';
  const [state, setState] = useState<ImageState>(() =>
    sha && p ? (p.cache.peek(sha) ?? { kind: 'loading' }) : { kind: 'loading' },
  );
  useEffect(() => {
    if (!p || !sha) return;
    let on = true;
    const local = p.cache.peek(sha);
    if (local) {
      setState(local);
      if (verify) void p.cache.verifyUploaded(sha, type).catch(() => undefined);
      return;
    }
    setState({ kind: 'loading' });
    p.cache.load(sha).then(
      (s) => on && setState(s),
      () => on && setState({ kind: 'unavailable', message: 'Couldn’t load this photo.' }),
    );
    return () => {
      on = false;
    };
  }, [p, sha, type, verify]);
  return state;
}
