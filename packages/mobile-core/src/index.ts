/*
 * What the mobile apps share beneath their screens: the session, the sign-in
 * form, and sync for one domain. No routes and nothing about one app here;
 * each app passes in its name, storage prefix, database and domain.
 *
 * `./sync` has the parts without native modules (for tests and plain code);
 * `./sync-tables` has only Drizzle definitions, which drizzle-kit loads.
 */
export * from './sync';
export {
  createSync,
  type CreateSyncOptions,
  type FoundAccount,
  type ServerChange,
  type SyncStatusInfo,
} from './sync/provider';
export {
  OtherAccountSection,
  SyncSections,
  describeSync,
  lastSynced,
  type SyncSectionsProps,
} from './sync/sync-status';
export {
  SessionProvider,
  useSession,
  type Credentials,
  type NextSession,
  type SessionProviderProps,
  type SessionState,
} from './session';
export { appInfo, type AppInfo, type EmbeddedConfig } from './about';
export { parseAccountLink, type AccountLink } from './account-link';
export { SignInForm, type SignInFormProps, type SignInValues } from './sign-in-form';
export { normalizeServerUrl } from './server-url';
