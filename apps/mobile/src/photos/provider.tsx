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
import { useSession } from '../session';
import { useLocalData } from '../sync/provider';
import { DeviceKv } from '../workout/kv';
import { useLiveWorkout } from '../workout/provider';
import { moduleOn, type ProgressPhotoRow } from '../workout/types';
import { type ImageState, PhotoCache } from './cache';
import { resizeForUpload } from './device';
import { type PhotoFiles, type Sha256, orphanFiles } from './files';
import { deviceFiles, deviceSha256 } from './files.device';
import { type PhotoInput, deletePlan, editWrites } from './photos';
import { type Picked, addPhoto } from './pipeline';
import { apiPhotoTransport } from './transport';
import { PhotoUploads, type UploadsSnapshot } from './uploads';

/*
 * Progress photos for the screens: the upload queue and download cache for
 * the app's lifetime, on the local database and the app's photo files. Uploads
 * and downloads use the signed-in session's API client (and stop with it),
 * and uploads hold while the `photos` module is off.
 */

export interface Photos {
  uploads: PhotoUploads;
  cache: PhotoCache;
  /** Resize → strip → hash → store → row → queue (pipeline.ts). */
  add: (picked: Picked, input: PhotoInput) => Promise<ProgressPhotoRow>;
  edit: (row: ProgressPhotoRow, input: PhotoInput) => Promise<void>;
  /** The row's tombstone; the local file too unless another row names it. */
  remove: (id: string) => Promise<void>;
}

const Ctx = createContext<Photos | null>(null);

export interface PhotosProviderProps {
  children: ReactNode;
  /** Tests: memory files, node's sha256 and a fake re-encode. */
  files?: PhotoFiles;
  sha256?: Sha256;
  resize?: (uri: string) => Promise<Uint8Array>;
}

export function PhotosProvider({
  children,
  files = deviceFiles,
  sha256 = deviceSha256,
  resize = resizeForUpload,
}: PhotosProviderProps) {
  const { db } = useLocalData();
  const { signedIn, api } = useSession();
  const { live, snap } = useLiveWorkout();
  // The uploads (made once per database) read the current rows through this.
  const liveRef = useRef(live);
  useEffect(() => {
    liveRef.current = live;
  }, [live]);
  const [parts, setParts] = useState<{ uploads: PhotoUploads; cache: PhotoCache } | null>(null);
  const [wired, setWired] = useState<object | null>(null);

  useEffect(() => {
    if (!db) return;
    const uploads = new PhotoUploads({
      kv: new DeviceKv(db),
      files,
      onError: (m) => console.warn('photo uploads:', m),
      named: (sha) => {
        const now = liveRef.current?.getSnapshot();
        return now?.loaded ? now.photos.some((r) => r.blob_sha256 === sha) : null;
      },
    });
    const cache = new PhotoCache({
      files,
      sha256,
      reupload: (sha, type) => uploads.enqueue(sha, type),
      queued: (sha) => uploads.getSnapshot().queued.has(sha),
    });
    void uploads.load();
    setParts({ uploads, cache });
    return () => {
      uploads.stop();
      setParts(null);
      setWired(null);
    };
  }, [db, files, sha256]);

  // A new session: uploads resume (the server may have photos on now). The
  // screens get the photos only once the transport is set (their effects run
  // before this one), so a first download isn't tried signed out.
  useEffect(() => {
    if (!parts) return;
    const transport = signedIn && api ? apiPhotoTransport(api) : null;
    parts.cache.setTransport(transport);
    parts.uploads.setTransport(transport);
    if (transport) void parts.uploads.resume();
    setWired({});
  }, [parts, signedIn, api]);

  const enabled = snap?.loaded ? moduleOn(snap.prefs, 'photos') : false;
  useEffect(() => {
    parts?.uploads.setEnabled(enabled);
  }, [parts, enabled]);

  // Once the rows are read: forget images and uploads of photos deleted meanwhile (here or elsewhere).
  const swept = useRef(false);
  const rows = snap?.loaded ? snap.photos : null;
  useEffect(() => {
    if (!parts || !rows || swept.current) return;
    swept.current = true;
    void (async () => {
      await parts.uploads.load();
      const named = new Set(rows.map((r) => r.blob_sha256));
      for (const sha of parts.uploads.getSnapshot().queued)
        if (!named.has(sha)) await parts.uploads.remove(sha);
      for (const sha of orphanFiles(files.list(), rows, parts.uploads.getSnapshot().queued))
        files.remove(sha);
    })().catch(() => undefined);
  }, [parts, rows, files]);

  const add = useCallback(
    async (picked: Picked, input: PhotoInput) => {
      if (!live || !parts) throw new Error('The local database is not open');
      return addPhoto(
        {
          resize,
          sha256,
          files,
          write: (w) => live.save(w),
          enqueue: (sha, type) => parts.uploads.enqueue(sha, type),
          uuid: randomUUID,
        },
        picked,
        input,
      );
    },
    [live, parts, resize, sha256, files],
  );

  const edit = useCallback(
    async (row: ProgressPhotoRow, input: PhotoInput) => {
      if (!live) throw new Error('The local database is not open');
      await live.save(editWrites(row, input));
    },
    [live],
  );

  const remove = useCallback(
    async (id: string) => {
      if (!live || !parts) throw new Error('The local database is not open');
      const { writes, orphaned } = deletePlan(live.getSnapshot().photos, id);
      await live.save(writes);
      if (orphaned) {
        await parts.uploads.remove(orphaned);
        files.remove(orphaned);
      }
    },
    [live, parts, files],
  );

  const value = useMemo(
    // `wired` is a new object per transport: the photo hooks run again with it.
    () => (parts && wired ? { uploads: parts.uploads, cache: parts.cache, add, edit, remove, wired } : null),
    [parts, wired, add, edit, remove],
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
  row: Pick<ProgressPhotoRow, 'blob_sha256' | 'content_type'> | null,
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
