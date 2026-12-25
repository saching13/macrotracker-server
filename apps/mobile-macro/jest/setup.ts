import type * as HealthModule from '../src/health/device';
import type * as HealthDeviceModule from '../test/health-device';
import type * as PhoneCryptoModule from '../test/phone-crypto';
import type * as PhotoKitModule from '../test/photo-kit';
import type * as ReminderDeviceModule from '../test/reminder-device';
import { Dimensions } from 'react-native';

// React Native's own Jest setup says the text size is 200%. Tests run at the
// standard size; one about large text sets its own.
beforeEach(() => {
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 } });
});

// The phone's random ids and bytes, and its encryption: Node's here (test/phone-crypto.ts).
jest.mock(
  'expo-crypto',
  () => jest.requireActual<typeof PhoneCryptoModule>('../test/phone-crypto').expoCrypto,
);
jest.mock('../modules/password-key', () => ({
  derive: jest.fn(jest.requireActual<typeof PhoneCryptoModule>('../test/phone-crypto').derive),
}));

// The photos' database and files, the camera and the library: in memory (test/photo-kit.ts).
jest.mock('../src/photos/db/client', () => ({
  openPhotosDb: () => jest.requireActual<typeof PhotoKitModule>('../test/photo-kit').openPhotosDb(),
}));
jest.mock(
  '../../../packages/mobile-photos/src/files.device',
  () => jest.requireActual<typeof PhotoKitModule>('../test/photo-kit').filesModule,
);
jest.mock(
  '../../../packages/mobile-photos/src/device',
  () => jest.requireActual<typeof PhotoKitModule>('../test/photo-kit').deviceModule,
);

// The phone's notifications: in memory (test/reminder-device.ts).
jest.mock('../src/reminders/device', () => ({
  reminderDevice: jest.requireActual<typeof ReminderDeviceModule>('../test/reminder-device').reminderDevice,
}));

// Apple Health: in memory (test/health-device.ts).
jest.mock('../src/health/device', () => ({
  ...jest.requireActual<typeof HealthModule>('../src/health/device'),
  healthDevice: jest.requireActual<typeof HealthDeviceModule>('../test/health-device').healthDevice,
}));
