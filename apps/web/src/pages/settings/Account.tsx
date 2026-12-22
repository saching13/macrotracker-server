import { useQuery } from '@tanstack/react-query';
import { api, ApiError, unwrap } from '../../api/client';
import { useAuth } from '../../auth';
import { useArea } from '../../shell';
import { ListRow, Section } from '../../ui';

/** The account's rows, the same in both areas: it's one account. */
export function AccountSection() {
  const { session, signOut } = useAuth();
  const to = `/${useArea()}/settings/$section` as const;
  const admin = session!.user.role === 'admin';
  const devices = useQuery({ queryKey: ['devices'], queryFn: () => unwrap(api.GET('/v1/devices')) });
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: () => unwrap(api.GET('/v1/tokens')) });
  const apps = useQuery({ queryKey: ['connections'], queryFn: () => unwrap(api.GET('/v1/connections')) });
  const hooks = useQuery({
    queryKey: ['webhooks'],
    queryFn: () => unwrap(api.GET('/v1/webhooks')),
    retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 2,
  });
  const people = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => unwrap(api.GET('/v1/admin/users')),
    enabled: admin,
  });
  const live = (rows?: { revoked_at: string | null }[]) => rows?.filter((r) => !r.revoked_at).length;
  const count = (n?: number) => (n === 0 ? 'None' : n);
  // Not while asking: a server with webhooks off would show the row and take it away again.
  const webhooks = hooks.isFetched && !(hooks.error instanceof ApiError && hooks.error.status === 404);
  return (
    <Section header="Account" footer={`Signed in as ${session!.user.email}`}>
      <ListRow title="Password" to={to} params={{ section: 'password' }} />
      <ListRow
        title="Signed-In Devices"
        value={count(live(devices.data))}
        to={to}
        params={{ section: 'devices' }}
      />
      <ListRow
        title="Access Tokens"
        value={count(live(tokens.data))}
        to={to}
        params={{ section: 'tokens' }}
      />
      <ListRow
        title="Connected Apps"
        value={count(apps.data?.length)}
        to={to}
        params={{ section: 'connections' }}
      />
      {webhooks && (
        <ListRow
          title="Webhooks"
          value={count(hooks.data?.length)}
          to={to}
          params={{ section: 'webhooks' }}
        />
      )}
      {admin && (
        <ListRow
          title="People on This Server"
          value={people.data?.length}
          to={to}
          params={{ section: 'people' }}
        />
      )}
      <ListRow title="Sign Out" destructive onPress={() => void signOut()} />
    </Section>
  );
}
