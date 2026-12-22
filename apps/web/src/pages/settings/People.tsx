import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '../../api/client';
import { AppButton, ErrorText, FieldRow, ListRow, Loading, Reveal, Section } from '../../ui';
import { when } from './shared';

/** Admins only: invite people and make password reset links. */
export function PeoplePage() {
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['admin-users'], queryFn: () => unwrap(api.GET('/v1/admin/users')) });
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const invite = useMutation({
    mutationFn: () =>
      unwrap(api.POST('/v1/admin/invites', { body: { email: email.trim(), role: 'member' } })),
    onSuccess: async (r) => {
      setLink({ email: email.trim(), url: r.url });
      setEmail('');
      await qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
  });
  const reset = useMutation({
    mutationFn: (u: { id: string; email: string }) =>
      unwrap(api.POST('/v1/admin/users/{id}/reset-link', { params: { path: { id: u.id } } })).then((r) => ({
        email: u.email,
        url: r.url,
      })),
    onSuccess: setLink,
  });
  if (!users.data) return users.error ? <ErrorText error={users.error} /> : <Loading />;
  return (
    <>
      <ErrorText error={reset.error ?? users.error} />
      <Section>
        {users.data.map((u) => (
          <ListRow
            key={u.id}
            title={u.display_name ?? u.email}
            detail={`${u.role === 'admin' ? 'Admin' : 'Member'} · ${
              u.pending ? 'invited' : `last sign-in ${when(u.last_sign_in_at)}`
            }`}
            trailing={
              <AppButton
                aria-label={`${u.pending ? 'New Link' : 'Reset Link'} for ${u.email}`}
                onClick={() => reset.mutate(u)}
              >
                {u.pending ? 'New Link' : 'Reset Link'}
              </AppButton>
            }
          />
        ))}
      </Section>
      <form
        className="page-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) invite.mutate();
        }}
      >
        <Section
          header="Invite Someone"
          footer="No email is sent: pass invite and reset links on yourself. They work once, for 24 hours."
        >
          <FieldRow
            label="Email"
            aria-label="Email to invite"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Section>
        <AppButton kind="filled" type="submit" wide disabled={!email.trim() || invite.isPending}>
          Create Invite Link
        </AppButton>
        <ErrorText error={invite.error} />
      </form>
      {link && (
        <Reveal key={link.url}>
          <Section header={`Link for ${link.email}`} footer="It works once, for 24 hours.">
            <ListRow
              title={
                <span className="copy-text" data-testid="action-link">
                  {link.url}
                </span>
              }
            />
          </Section>
        </Reveal>
      )}
    </>
  );
}
