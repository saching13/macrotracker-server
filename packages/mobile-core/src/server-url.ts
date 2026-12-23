/**
 * The server URL as typed on the sign-in screen, made into an origin:
 * `100.64.0.7:8080` → `http://100.64.0.7:8080`. Plain HTTP is the default
 * because tailnet and LAN servers usually have no certificate. A trailing
 * API prefix (`/macro`, `/fitness`, `/v1`) is dropped: the app adds those
 * itself, and account routes live at `/v1`, not under a domain. Null when it
 * isn't a usable http(s) URL.
 */
export function normalizeServerUrl(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  // Not `new URL()`: React Native's URL is incomplete.
  const m = /^(https?):\/\/([^/?#\s]+)(\/[^?#\s]*)?$/i.exec(s);
  if (!m) return null;
  const path = (m[3] ?? '').replace(/\/+$/, '').replace(/\/(?:(?:macro|fitness)(?:\/v1)?|v1)$/i, '');
  return `${m[1]!.toLowerCase()}://${m[2]}${path}`;
}
