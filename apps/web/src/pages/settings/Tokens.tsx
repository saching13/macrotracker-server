import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import {
  AppButton,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  Reveal,
  Section,
  SwitchRow,
  useConfirm,
} from '../../ui';
import { SCOPE_LABELS, when } from './shared';

export function TokensPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: () => unwrap(api.GET('/v1/tokens')) });
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['mcp:read']);
  // Kept apart from the mutation, which forgets it as soon as the next one starts.
  const [created, setCreated] = useState<{ id: string; token: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/tokens', {
          body: { name: name.trim(), scopes: scopes as Schemas['ApiToken']['scopes'] },
        }),
      ),
    onSuccess: async (t) => {
      setCreated(t);
      setName('');
      await qc.invalidateQueries({ queryKey: ['tokens'] });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/v1/tokens/{id}', { params: { path: { id } } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tokens'] }),
  });
  if (!tokens.data) return tokens.error ? <ErrorText error={tokens.error} /> : <Loading />;
  const live = tokens.data.filter((t) => !t.revoked_at);
  return (
    <>
      <ErrorText error={revoke.error ?? tokens.error} />
      {live.length > 0 && (
        <Section>
          {live.map((t) => (
            <ListRow
              key={t.id}
              title={t.name}
              detail={`${t.scopes.map((s) => SCOPE_LABELS[s] ?? s).join(' · ')} · last used ${when(t.last_used_at)}`}
              trailing={
                <AppButton
                  kind="destructive"
                  aria-label={`Revoke ${t.name}`}
                  onClick={async () => {
                    const yes = await confirm({
                      title: `Revoke “${t.name}”?`,
                      message: 'Whatever uses this token stops working at once.',
                      action: 'Revoke',
                      destructive: true,
                    });
                    if (yes) revoke.mutate(t.id);
                  }}
                >
                  Revoke
                </AppButton>
              }
            />
          ))}
        </Section>
      )}
      <form
        className="page-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && scopes.length > 0) create.mutate();
        }}
      >
        <Section
          header="Create a Token"
          footer="For AI agents and scripts (MCP). A token can only do what’s switched on here, and never manage your account."
        >
          <FieldRow
            label="Name"
            aria-label="Token name"
            placeholder="Claude"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {Object.entries(SCOPE_LABELS).map(([s, label]) => (
            <SwitchRow
              key={s}
              title={label}
              value={scopes.includes(s)}
              onChange={(on) => setScopes((all) => (on ? [...all, s] : all.filter((x) => x !== s)))}
            />
          ))}
        </Section>
        <ErrorText error={create.error} />
        <AppButton
          kind="filled"
          type="submit"
          wide
          disabled={!name.trim() || scopes.length === 0 || create.isPending}
        >
          Create Token
        </AppButton>
      </form>
      {created && (
        <Reveal key={created.id}>
          <Section header="New Token" footer="Copy it now; it won’t be shown again.">
            <ListRow
              title={
                <span className="copy-text" data-testid="new-token">
                  {created.token}
                </span>
              }
            />
          </Section>
        </Reveal>
      )}
    </>
  );
}
