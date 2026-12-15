import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, ApiError, type Schemas, unwrap } from '../api/client';
import { Section } from '../components/ui';

type EventType = Schemas['WebhookEventType'];
type Hook = Schemas['Webhook'];

const EVENT_LABELS: Record<EventType, string> = {
  'workout.finished': 'Workout finished',
  'pr.set': 'Personal record',
  'weight.logged': 'Weigh-in logged',
};

const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
    : '';

function state(h: Hook): string {
  if (h.disabled_reason === 'failing') return 'Off: deliveries kept failing';
  if (!h.active) return 'Off';
  if (!h.last_delivery) return 'No deliveries yet';
  const { status, response_status, at } = h.last_delivery;
  return `${status === 'succeeded' ? 'Delivered' : 'Failed'}${response_status ? ` (${response_status})` : ''} ${when(at)}`;
}

/**
 * Signed webhooks in Settings: POSTs to your own endpoint (on the tailnet or
 * the internet) when a workout finishes, a record falls or a weigh-in is
 * logged. Hidden when the server has webhooks turned off.
 */
export function Webhooks() {
  const qc = useQueryClient();
  const hooks = useQuery({
    queryKey: ['webhooks'],
    queryFn: () => unwrap(api.GET('/v1/webhooks')),
    retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 2,
  });
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<EventType[]>(['workout.finished']);
  // Secrets just shown, by hook: each stays until the page is left (they can't be fetched again).
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const showSecret = (id: string, value: string) => setSecrets((all) => ({ ...all, [id]: value }));
  const refresh = () => qc.invalidateQueries({ queryKey: ['webhooks'] });
  const create = useMutation({
    mutationFn: () => unwrap(api.POST('/v1/webhooks', { body: { url: url.trim(), events } })),
    onSuccess: async (h) => {
      showSecret(h.id, h.secret);
      setUrl('');
      await refresh();
    },
  });
  if (hooks.error instanceof ApiError && hooks.error.status === 404) return null;
  return (
    <Section
      header="Webhooks"
      footer="Signed POSTs (Standard Webhooks: webhook-id, webhook-timestamp, webhook-signature) to your own endpoint. Failed deliveries are retried for about a day; a hook that keeps failing is turned off."
    >
      {(hooks.data ?? []).map((h) => (
        <HookRow
          key={h.id}
          hook={h}
          secret={secrets[h.id] ?? null}
          onSecret={(value) => showSecret(h.id, value)}
        />
      ))}
      <form
        className="row"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (url.trim() && events.length > 0) create.mutate();
        }}
      >
        <span className="grow">
          <input
            className="input"
            type="url"
            placeholder="https://example.com/hooks/macrotracker"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Webhook URL"
          />
          <div className="small" style={{ marginTop: 'var(--space-s)' }}>
            {(Object.keys(EVENT_LABELS) as EventType[]).map((ev) => (
              <label key={ev} style={{ marginRight: 'var(--space-l)' }}>
                <input
                  type="checkbox"
                  checked={events.includes(ev)}
                  onChange={(e) =>
                    setEvents(e.target.checked ? [...events, ev] : events.filter((x) => x !== ev))
                  }
                />{' '}
                {EVENT_LABELS[ev]}
              </label>
            ))}
          </div>
        </span>
        <button
          className="button tonal"
          type="submit"
          disabled={!url.trim() || events.length === 0 || create.isPending}
        >
          Add
        </button>
      </form>
      {create.isError && <div className="row error">{create.error.message}</div>}
    </Section>
  );
}

function HookRow({
  hook: h,
  secret,
  onSecret,
}: {
  hook: Hook;
  secret: string | null;
  onSecret: (value: string) => void;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  // Deleting and replacing the secret break a working receiver: each asks first, in place.
  const [confirming, setConfirming] = useState<'delete' | 'rotate' | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['webhooks'] });
  const path = { params: { path: { id: h.id } } };
  const deliveries = useQuery({
    queryKey: ['webhooks', h.id, 'deliveries'],
    queryFn: () => unwrap(api.GET('/v1/webhooks/{id}/deliveries', path)),
    enabled: open,
  });
  const toggle = useMutation({
    mutationFn: () => unwrap(api.PATCH('/v1/webhooks/{id}', { ...path, body: { active: !h.active } })),
    onSuccess: refresh,
  });
  const test = useMutation({
    mutationFn: () => unwrap(api.POST('/v1/webhooks/{id}/test', path)),
    onSuccess: async () => {
      setOpen(true);
      await refresh();
    },
  });
  const rotate = useMutation({
    mutationFn: () => unwrap(api.POST('/v1/webhooks/{id}/rotate-secret', path)),
    onSuccess: (r) => {
      setConfirming(null);
      onSecret(r.secret);
    },
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/v1/webhooks/{id}', path)),
    onSuccess: refresh,
  });
  const failed = toggle.error ?? test.error ?? rotate.error ?? remove.error;
  return (
    <>
      <div className="row" data-testid="webhook">
        <span className="grow">
          <div className="name">{h.url}</div>
          <div className="secondary small">
            {h.events.map((e) => EVENT_LABELS[e] ?? e).join(' · ')} · {state(h)}
          </div>
        </span>
      </div>
      <div className="row">
        <span className="grow">
          <button
            className="button plain"
            type="button"
            onClick={() => test.mutate()}
            disabled={test.isPending}
          >
            Send test
          </button>
          <button className="button plain" type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
            Deliveries
          </button>
          <button
            className="button plain"
            type="button"
            onClick={() => setConfirming('rotate')}
            aria-label={`New secret for ${h.url}`}
          >
            New secret
          </button>
          <button className="button plain" type="button" onClick={() => toggle.mutate()}>
            {h.active ? 'Turn off' : 'Turn on'}
          </button>
        </span>
        <button
          className="button danger"
          type="button"
          onClick={() => setConfirming('delete')}
          aria-label={`Delete the webhook to ${h.url}`}
        >
          Delete
        </button>
      </div>
      {confirming && (
        <div className="row" role="alert" data-testid="webhook-confirm">
          <span className="grow">
            {confirming === 'delete'
              ? 'Delete this webhook? Deliveries still queued for it are dropped.'
              : 'Replace the signing secret? Deliveries are signed with the new one at once, so the receiver must be updated.'}
          </span>
          <button className="button plain" type="button" onClick={() => setConfirming(null)}>
            Cancel
          </button>
          <button
            className={confirming === 'delete' ? 'button danger' : 'button tonal'}
            type="button"
            disabled={remove.isPending || rotate.isPending}
            onClick={() => (confirming === 'delete' ? remove.mutate() : rotate.mutate())}
          >
            {confirming === 'delete' ? 'Delete' : 'Replace secret'}
          </button>
        </div>
      )}
      {secret && (
        <div className="row">
          <span className="grow">
            <div>Signing secret: copy it now; it won’t be shown again.</div>
            <div className="token" data-testid="webhook-secret">
              {secret}
            </div>
          </span>
        </div>
      )}
      {open && (
        <div className="row">
          <span className="grow small">
            {deliveries.data?.length === 0 && <div className="secondary">No deliveries yet.</div>}
            {deliveries.data?.map((d) => (
              <div key={d.id}>
                {when(d.last_attempt_at ?? d.created_at)} · {d.event_type} ·{' '}
                {d.status === 'succeeded'
                  ? `delivered (${d.response_status})`
                  : d.status === 'pending'
                    ? `retrying (${d.error ?? 'queued'}, attempt ${d.attempts})`
                    : `failed (${d.error ?? d.response_status})`}
              </div>
            ))}
          </span>
        </div>
      )}
      {failed && <div className="row error">{failed.message}</div>}
    </>
  );
}
