import { deviceSha256 } from '@macrotracker/mobile-photos/files.device';
import { type ReactNode, createContext, useContext, useEffect, useState } from 'react';
import { useSession } from '../session';
import { MediaCache, type MediaState } from './cache';
import type { MediaFiles, Sha256 } from './files';
import { deviceMediaFiles } from './files.device';
import { apiMediaTransport } from './transport';

/*
 * Exercise media for the screens: one cache for the app's lifetime, which
 * downloads with the signed-in session's client (and stops with it).
 */

const Ctx = createContext<{ cache: MediaCache; wired: object } | null>(null);

export interface MediaProviderProps {
  children: ReactNode;
  /** Tests: memory files and node's sha256. */
  files?: MediaFiles;
  sha256?: Sha256;
  maxBytes?: number;
}

export function MediaProvider({
  children,
  files = deviceMediaFiles,
  sha256 = deviceSha256,
  maxBytes,
}: MediaProviderProps) {
  const { signedIn, api } = useSession();
  const [cache] = useState(() => new MediaCache({ files, sha256, maxBytes }));
  const [value, setValue] = useState<{ cache: MediaCache; wired: object } | null>(null);
  useEffect(() => {
    cache.setTransport(signedIn && api ? apiMediaTransport(api) : null);
    // A new object per transport: the media hooks load again with it.
    setValue({ cache, wired: {} });
  }, [cache, signedIn, api]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** A media file as a local file, downloading it when this phone doesn't have it. */
export function useMediaFile(sha256: string | null): MediaState {
  const ctx = useContext(Ctx);
  const [state, setState] = useState<MediaState>(() =>
    sha256 && ctx ? (ctx.cache.peek(sha256) ?? { kind: 'loading' }) : { kind: 'loading' },
  );
  useEffect(() => {
    if (!sha256) return;
    if (!ctx) {
      setState({ kind: 'unavailable' });
      return;
    }
    let on = true;
    const local = ctx.cache.peek(sha256);
    if (local) {
      setState(local);
      return;
    }
    setState({ kind: 'loading' });
    ctx.cache.load(sha256).then(
      (s) => on && setState(s),
      () => on && setState({ kind: 'unavailable' }),
    );
    return () => {
      on = false;
    };
  }, [ctx, sha256]);
  return state;
}
