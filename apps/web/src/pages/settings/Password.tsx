import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '../../api/client';
import { AppButton, ErrorText, FieldRow, Section } from '../../ui';

export function PasswordPage() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const change = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/v1/auth/change-password', { body: { current_password: current, new_password: next } }),
      ),
    onSuccess: () => {
      setCurrent('');
      setNext('');
    },
  });
  return (
    <form
      className="page-body"
      onSubmit={(e) => {
        e.preventDefault();
        change.mutate();
      }}
    >
      <Section footer="At least 10 characters. Changing it signs out every other device.">
        <FieldRow
          label="Current"
          aria-label="Current password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <FieldRow
          label="New"
          aria-label="New password"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </Section>
      <ErrorText error={change.error} />
      {change.isSuccess && <p role="status">Password changed.</p>}
      <AppButton kind="filled" type="submit" wide disabled={!current || next.length < 10 || change.isPending}>
        Change Password
      </AppButton>
    </form>
  );
}
