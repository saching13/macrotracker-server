import { normalizeServerUrl } from './server-url';

/** An invite or password-reset link the server's admin sent: `{server}/accept-invite#type=…&token_hash=…`. */
export interface AccountLink {
  serverUrl: string;
  type: 'invite' | 'recovery';
  token: string;
}

const PAGE = /^(.+?)\/(?:accept-invite|reset-password)\/?(?:#(.*))?$/;

/**
 * Reads such a link (apps/api/src/routes/admin.ts makes them). Null when the
 * text isn't one; `incomplete` when it is, but was cut off.
 */
export function parseAccountLink(text: string): AccountLink | 'incomplete' | null {
  const m = PAGE.exec(text.trim());
  const serverUrl = m && normalizeServerUrl(m[1]!);
  if (!serverUrl) return null;
  // Not `URLSearchParams`: React Native's is incomplete.
  const part = (name: string) =>
    (m[2] ?? '')
      .split('&')
      .find((p) => p.startsWith(`${name}=`))
      ?.slice(name.length + 1);
  const type = part('type');
  let token: string;
  try {
    token = decodeURIComponent(part('token_hash') ?? '');
  } catch {
    return 'incomplete';
  }
  if ((type !== 'invite' && type !== 'recovery') || token.length < 10) return 'incomplete';
  return { serverUrl, type, token };
}
