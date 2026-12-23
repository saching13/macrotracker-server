/*
 * Settings › About, kept pure so it's tested without a device: the version and
 * build come from the app config embedded at build time (`app.config.ts`).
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
