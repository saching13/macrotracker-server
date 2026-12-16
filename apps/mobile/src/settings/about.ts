/*
 * Settings › About and the web links, kept pure so they're tested without a
 * device: the version and build come from the app config embedded at build
 * time (`app.config.ts`), and the web pages from the server the phone signed
 * in to (the API serves the web app at the same origin).
 */

/** The parts of the embedded app config this reads (`Constants.expoConfig`). */
export interface EmbeddedConfig {
  version?: string;
  ios?: { buildNumber?: string };
  android?: { versionCode?: number };
  extra?: { commit?: string | null };
}

export interface AppInfo {
  /** "0.1.0". */
  version: string;
  /** "42", or null when the build didn't set one (build 1 is the unset default). */
  build: string | null;
  /** The short commit the build was made from, when known. */
  commit: string | null;
  /** One line for the About row: "0.1.0 (42)", "0.1.0 (development)". */
  label: string;
}

export function appInfo(
  config: EmbeddedConfig | null | undefined,
  os: 'ios' | 'android' | string,
  dev: boolean,
): AppInfo {
  const version = config?.version ?? '0.0.0';
  const raw = os === 'ios' ? config?.ios?.buildNumber : config?.android?.versionCode?.toString();
  const build = raw && raw !== '1' ? raw : null;
  // An unset commit can arrive as {}: Expo embeds the config's null as an empty object.
  const rawCommit: unknown = config?.extra?.commit;
  const commit = typeof rawCommit === 'string' && rawCommit ? rawCommit.slice(0, 7) : null;
  const label = dev ? `${version} (development)` : build ? `${version} (${build})` : version;
  return { version, build, commit, label };
}

/** The web app's import and export page on the signed-in server. */
export const WEB_IMPORT_PATH = '/fitness/import';

/** A page of the web app on `serverUrl` (an origin, as the sign-in screen stores it). */
export function webUrl(serverUrl: string | null, path: string): string | null {
  if (!serverUrl) return null;
  return `${serverUrl.replace(/\/+$/, '')}${path}`;
}
