/*
 * Settings › About (see packages/mobile-core) and the web links, kept pure so
 * they're tested without a device: the web pages are on the server the phone
 * signed in to (the API serves the web app at the same origin).
 */

export { appInfo, type AppInfo, type EmbeddedConfig } from '@macrotracker/mobile-core';

/** The web app's import and export page on the signed-in server. */
export const WEB_IMPORT_PATH = '/fitness/import';

/** A page of the web app on `serverUrl` (an origin, as the sign-in screen stores it). */
export function webUrl(serverUrl: string | null, path: string): string | null {
  if (!serverUrl) return null;
  return `${serverUrl.replace(/\/+$/, '')}${path}`;
}
