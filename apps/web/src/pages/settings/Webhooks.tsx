import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiError, type Schemas, unwrap } from '../../api/client';
import { AppButton, ErrorText, FieldRow, ListRow, Loading, Section, SwitchRow, useConfirm } from '../../ui';
import { when } from './shared';

type EventType = Schemas['WebhookEventType'];
type Hook = Schemas['Webhook'];

const EVENT_LABELS: Record<EventType, string> = {
  'workout.finished': 'Workout finished',
  'pr.set': 'Personal record',
  'weight.logged': 'Weigh-in logged',
};

function state(h: Hook): string {
  if (h.disabled_reason === 'failing') return 'Off: deliveries kept failing';
  if (!h.active) return 'Off';
  if (!h.last_delivery) return 'No deliveries yet';
  const { status, response_status, at } = h.last_delivery;
  return `${status === 'succeeded' ? 'Delivered' : 'Failed'}${response_status ? ` (${response_status})` : ''} ${when(at)}`;
}

/**
 * Signed webhooks: POSTs to your own endpoint (on the tailnet or the
 * internet) when a workout finishes, a record falls or a weigh-in is logged.
 */
export function WebhooksPage() {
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
  const create = useMutation({
    mutationFn: () => unwrap(api.POST('/v1/webhooks', { body: { url: url.trim(), events } })),
    onSuccess: async (h) => {
      showSecret(h.id, h.secret);
      setUrl('');
      await qc.invalidateQueries({ queryKey: ['webhooks'] });
    },
  });
  if (hooks.error instanceof ApiError && hooks.error.status === 404) {
    return <p>Webhooks are switched off on this server.</p>;
  }
  if (!hooks.data) return hooks.error ? <ErrorText error={hooks.error} /> : <Loading />;
  return (
    <>
      <ErrorText error={hooks.error} />
      {hooks.data.map((h) => (
        <HookSection
          key={h.id}
          hook={h}
          secret={secrets[h.id] ?? null}
          onSecret={(value) => showSecret(h.id, value)}
        />
      ))}
      <form
        className="page-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim() && events.length > 0) create.mutate();
        }}
      >
        <Section
          header="Add a Webhook"
          footer="Signed POSTs (Standard Webhooks: webhook-id, webhook-timestamp, webhook-signature) to your own endpoint. Failed deliveries are retried for about a day; a hook that keeps failing is turned off."
        >
          <FieldRow
            label="Address"
            aria-label="Webhook address"
            type="url"
            placeholder="https://example.com/hook"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          {(Object.keys(EVENT_LABELS) as EventType[]).map((ev) => (
            <SwitchRow
              key={ev}
              title={EVENT_LABELS[ev]}
              value={events.includes(ev)}
              onChange={(on) => setEvents((all) => (on ? [...all, ev] : all.filter((x) => x !== ev)))}
            />
          ))}
        </Section>
        <ErrorText error={create.error} />
        <AppButton
          kind="filled"
          type="submit"
          wide
          disabled={!url.trim() || events.length === 0 || create.isPending}
        >
          Add Webhook
        </AppButton>
      </form>
    </>
  );
}

function HookSection({
  hook: h,
  secret,
  onSecret,
}: {
  hook: Hook;
  secret: string | null;
  onSecret: (value: string) => void;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['webhooks'] });
  const path = { params: { path: { id: h.id } } };
  const deliveries = useQuery({
    queryKey: ['webhooks', h.id, 'deliveries'],
    queryFn: () => unwrap(api.GET('/v1/webhooks/{id}/deliveries', path)),
    enabled: open,
  });
  const toggle = useMutation({
    mutationFn: (active: boolean) => unwrap(api.PATCH('/v1/webhooks/{id}', { ...path, body: { active } })),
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
    onSuccess: (r) => onSecret(r.secret),
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/v1/webhooks/{id}', path)),
    onSuccess: refresh,
  });
  return (
    <div role="group" aria-label={`Webhook to ${h.url}`}>
      <Section>
        <ListRow
          testId="webhook"
          title={h.url}
          detail={`${h.events.map((e) => EVENT_LABELS[e] ?? e).join(' · ')} · ${state(h)}`}
        />
        {secret && (
          <ListRow
            title="Signing secret: copy it now; it won’t be shown again."
            detail={
              <span className="copy-text" data-testid="webhook-secret">
                {secret}
              </span>
            }
          />
        )}
        <SwitchRow title="On" value={h.active} onChange={(on) => toggle.mutate(on)} />
        <ListRow title="Send Test" action onPress={() => !test.isPending && test.mutate()} />
        <ListRow title={open ? 'Hide Deliveries' : 'Show Deliveries'} action onPress={() => setOpen(!open)} />
        {open && deliveries.data?.length === 0 && <ListRow title="No deliveries yet" />}
        {open &&
          deliveries.data?.map((d) => (
            <ListRow
              key={d.id}
              title={d.event_type}
              detail={`${when(d.last_attempt_at ?? d.created_at)} · ${
                d.status === 'succeeded'
                  ? `delivered (${d.response_status})`
                  : d.status === 'pending'
                    ? `retrying (${d.error ?? 'queued'}, attempt ${d.attempts})`
                    : `failed (${d.error ?? d.response_status})`
              }`}
            />
          ))}
        <ListRow
          title="New Secret…"
          action
          onPress={async () => {
            const yes = await confirm({
              title: 'Replace the Signing Secret?',
              message: 'Deliveries are signed with the new one at once, so the receiver must be updated.',
              action: 'Replace',
              destructive: true,
            });
            if (yes) rotate.mutate();
          }}
        />
        <ListRow
          title="Delete Webhook…"
          destructive
          onPress={async () => {
            const yes = await confirm({
              title: 'Delete This Webhook?',
              message: 'Deliveries still queued for it are dropped.',
              action: 'Delete',
              destructive: true,
            });
            if (yes) remove.mutate();
          }}
        />
      </Section>
      <ErrorText error={toggle.error ?? test.error ?? rotate.error ?? remove.error} />
    </div>
  );
}
