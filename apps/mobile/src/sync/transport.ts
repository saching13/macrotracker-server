import type { ApiClient } from '@macrotracker/api-client';
import { apiTransport as coreTransport } from '@macrotracker/mobile-core/sync';
import { FITNESS_SYNC, type FitnessTable } from '@macrotracker/shared';
import type { SyncTransport } from './types';

/** `/fitness/v1/sync/*` through the generated API client. */
export function apiTransport(api: ApiClient, timeoutMs?: number): SyncTransport {
  return coreTransport<FitnessTable>(api, FITNESS_SYNC.name, timeoutMs);
}
