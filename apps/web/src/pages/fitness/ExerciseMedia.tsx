import { mediaCredits, mediaFrames, mediaThumbnail } from '@macrotracker/shared/fitness';
import { useEffect, useState } from 'react';
import { api, type Schemas } from '../../api/client';
import { SmallOrb } from '../../components/ui';

/*
 * Exercise media (the catalog's pictures, later GIFs and videos). The media
 * route needs the session's token like every API call (the owner's own media
 * may not be redistributable, so nothing is public), and the token lives only
 * in memory: files are fetched with the client and shown from blob: URLs.
 * Plain fetch + blob URLs work over plain HTTP too.
 */

type Media = Schemas['ExerciseMedia'];

/** How long each frame of the start/end animation shows. */
const FRAME_MS = 1000;
/** Blob URLs kept for the page's lifetime, at most (least recently used go first). */
const MAX_URLS = 200;

const urls = new Map<string, Promise<string | null>>();

/** A media file as a blob: URL; null when the server doesn't have it. Rejects when offline. */
function mediaUrl(sha256: string): Promise<string | null> {
  const had = urls.get(sha256);
  if (had) {
    urls.delete(sha256);
    urls.set(sha256, had);
    return had;
  }
  const p = (async () => {
    const { data, response } = await api.GET('/fitness/v1/catalog/media/{sha256}', {
      params: { path: { sha256 } },
      parseAs: 'blob',
    });
    if (!response.ok || !data) {
      if (response.status === 404) return null;
      throw new Error(`The server answered ${response.status}`);
    }
    return URL.createObjectURL(data as Blob);
  })();
  // A failed download is tried again next time.
  p.catch(() => urls.delete(sha256));
  urls.set(sha256, p);
  while (urls.size > MAX_URLS) {
    const [oldest, old] = urls.entries().next().value!;
    urls.delete(oldest);
    void old.then((u) => u && URL.revokeObjectURL(u)).catch(() => undefined);
  }
  return p;
}

type UrlState = { kind: 'loading' } | { kind: 'ready'; url: string } | { kind: 'missing' };

function useMediaUrl(sha256: string | null): UrlState {
  const [state, setState] = useState<UrlState>({ kind: 'loading' });
  useEffect(() => {
    if (!sha256) return;
    let on = true;
    setState({ kind: 'loading' });
    mediaUrl(sha256).then(
      (url) => on && setState(url ? { kind: 'ready', url } : { kind: 'missing' }),
      () => on && setState({ kind: 'missing' }),
    );
    return () => {
      on = false;
    };
  }, [sha256]);
  return state;
}

function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const on = () => setReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return reduced;
}

const ROLE_LABEL: Record<string, string> = { start: 'Start position', end: 'End position', demo: 'Demo' };

function Picture({ media, alt }: { media: Media; alt: string }) {
  const state = useMediaUrl(media.sha256);
  const ratio = media.width && media.height ? `${media.width} / ${media.height}` : '3 / 2';
  return (
    <div className="exercise-media-frame" style={{ aspectRatio: ratio }}>
      {state.kind === 'ready' ? (
        media.kind === 'video' ? (
          // No autoplay: the reader starts it.
          <video
            src={state.url}
            controls
            muted
            loop
            playsInline
            aria-label={alt}
            data-testid="exercise-media-video"
          />
        ) : (
          <img src={state.url} alt={alt} data-testid="exercise-media-image" />
        )
      ) : state.kind === 'loading' ? (
        <SmallOrb label="Loading the picture" />
      ) : (
        <span className="secondary small">No picture on this server.</span>
      )}
    </div>
  );
}

/**
 * An exercise's pictures: start and end position alternate as a two-frame
 * animation, which plays by itself unless the reader prefers reduced motion,
 * with Play/Pause and Start/End to step through by hand. Start/end videos
 * and a demo (picture, GIF or video) show below; a GIF only after a click
 * under reduced motion; videos never autoplay. The credits name every listed
 * file's source, so they don't change with the frame on show.
 */
export function ExerciseMediaView({ media, title }: { media: Media[]; title: string }) {
  const reduced = usePrefersReducedMotion();
  const frames = mediaFrames(media);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const playing = frames.length === 2 && (chosen ?? !reduced);
  const [index, setIndex] = useState(0);
  const [showDemo, setShowDemo] = useState(false);
  // Both frames load at once, so the animation doesn't wait on the second.
  useMediaUrl(frames[1]?.sha256 ?? null);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % 2), FRAME_MS);
    return () => clearInterval(t);
  }, [playing]);
  const demo = media.find((m) => m.role === 'demo');
  // Start/end as videos: not frames of the animation, each its own player.
  const videos = media.filter((m) => m.role !== 'demo' && m.kind === 'video');
  if (frames.length === 0 && !demo && videos.length === 0) return null;
  const shown = frames[frames.length === 2 ? index : 0];
  return (
    <section className="exercise-media" aria-label="Pictures">
      {shown && <Picture media={shown} alt={`${title}: ${ROLE_LABEL[shown.role] ?? shown.role}`} />}
      {frames.length === 2 && (
        <div className="exercise-media-controls">
          <button
            type="button"
            className="button plain"
            aria-pressed={playing}
            onClick={() => {
              setChosen(!playing);
              if (playing) setIndex(0);
            }}
          >
            {playing ? 'Pause' : 'Play'}
          </button>
          <div className="segmented" role="group" aria-label="Position">
            {frames.map((f, i) => (
              <button
                key={f.sha256 + f.role}
                type="button"
                aria-pressed={index === i}
                onClick={() => {
                  setChosen(false);
                  setIndex(i);
                }}
              >
                {f.role === 'start' ? 'Start' : 'End'}
              </button>
            ))}
          </div>
        </div>
      )}
      {videos.map((v) => (
        <Picture key={v.sha256 + v.role} media={v} alt={`${title}: ${ROLE_LABEL[v.role] ?? v.role}`} />
      ))}
      {demo &&
        (demo.kind !== 'gif' || !reduced || showDemo ? (
          <Picture media={demo} alt={`${title}: demo`} />
        ) : (
          <button type="button" className="button plain" onClick={() => setShowDemo(true)}>
            Show the animated demo
          </button>
        ))}
      <p className="footer">Pictures: {mediaCredits(media).join('; ')}.</p>
    </section>
  );
}

/** A small still picture of an exercise for lists; an empty tile when it has none (or only a GIF). */
export function ExerciseThumb({ media }: { media: Media[] }) {
  const thumb = mediaThumbnail(media);
  const state = useMediaUrl(thumb?.sha256 ?? null);
  return (
    <span className="exercise-thumb" aria-hidden="true">
      {thumb && state.kind === 'ready' && <img src={state.url} alt="" />}
    </span>
  );
}
