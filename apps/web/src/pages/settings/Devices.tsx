import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '../../api/client';
import { AppButton, ErrorText, ListRow, Loading, Section, useConfirm } from '../../ui';
import { SCOPE_LABELS, when } from './shared';

export function DevicesPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const devices = useQuery({ queryKey: ['devices'], queryFn: () => unwrap(api.GET('/v1/devices')) });
  const revoke = useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/v1/devices/{id}', { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['devices'] }),
  });
  if (devices.isPending) return <Loading />;
  if (devices.isError) return <ErrorText error={devices.error} />;
  return (
    <>
      <ErrorText error={revoke.error} />
      <Section footer="Signing a device out stops it at once; it has to sign in again.">
        {devices.data
          .filter((d) => !d.revoked_at)
          .map((d) => (
            <ListRow
              key={d.id}
              title={d.name}
              detail={d.current ? 'This browser' : `Last seen ${when(d.last_seen_at)}`}
              trailing={
                !d.current && (
                  <AppButton
                    kind="destructive"
                    aria-label={`Sign Out ${d.name}`}
                    onClick={async () => {
                      const yes = await confirm({
                        title: `Sign Out “${d.name}”?`,
                        message: 'It has to sign in again before it can sync.',
                        action: 'Sign Out',
                        destructive: true,
                      });
                      if (yes) revoke.mutate(d.id);
                    }}
                  >
                    Sign Out
                  </AppButton>
                )
              }
            />
          ))}
      </Section>
    </>
  );
}

export function ConnectionsPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const list = useQuery({ queryKey: ['connections'], queryFn: () => unwrap(api.GET('/v1/connections')) });
  const revoke = useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/v1/connections/{id}', { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['connections'] }),
  });
  if (list.isPending) return <Loading />;
  if (list.isError) return <ErrorText error={list.error} />;
  return (
    <>
      <ErrorText error={revoke.error} />
      <Section footer="Apps you allowed through the sign-in page, such as Claude connectors.">
        {list.data.length === 0 && <ListRow title="No connected apps" />}
        {list.data.map((c) => (
          <ListRow
            key={c.id}
            title={c.client_name}
            detail={`${c.scopes.map((s) => SCOPE_LABELS[s] ?? s).join(' · ')} · last used ${when(c.last_used_at)}`}
            trailing={
              <AppButton
                kind="destructive"
                aria-label={`Disconnect ${c.client_name}`}
                onClick={async () => {
                  const yes = await confirm({
                    title: `Disconnect “${c.client_name}”?`,
                    message: 'It loses access at once. You can allow it again from the app.',
                    action: 'Disconnect',
                    destructive: true,
                  });
                  if (yes) revoke.mutate(c.id);
                }}
              >
                Disconnect
              </AppButton>
            }
          />
        ))}
      </Section>
    </>
  );
}
