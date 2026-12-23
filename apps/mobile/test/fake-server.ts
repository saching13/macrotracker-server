import {
  FakeServer as CoreServer,
  FakeTransport as CoreTransport,
  type FakeServerOptions as CoreOptions,
} from '@macrotracker/mobile-core/test/fake-server';
import { FITNESS_SYNC, fitnessRowRule, type FitnessTable } from '@macrotracker/shared';

/* packages/mobile-core's fake sync server, serving the fitness domain. */

export type { Fault } from '@macrotracker/mobile-core/test/fake-server';

export type FakeServerOptions = Omit<CoreOptions<FitnessTable>, 'def' | 'rowRule'>;

export class FakeServer extends CoreServer<FitnessTable> {
  constructor(o: FakeServerOptions) {
    super({ ...o, def: FITNESS_SYNC, rowRule: fitnessRowRule });
  }
}

export class FakeTransport extends CoreTransport<FitnessTable> {}
