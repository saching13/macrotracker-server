import type { LocalDomain } from '@macrotracker/mobile-core/sync';
import { FITNESS_SYNC, fitnessRowRule, type FitnessTable } from '@macrotracker/shared';
import { fitTables } from '../db/schema';
import { LOCAL_SCHEMA_VERSION } from './types';

/** The fitness domain on this phone, for packages/mobile-core's sync. */
export const fitnessDomain: LocalDomain<FitnessTable> = {
  def: FITNESS_SYNC,
  tables: fitTables,
  schemaVersion: LOCAL_SCHEMA_VERSION,
  rowRule: fitnessRowRule,
};
