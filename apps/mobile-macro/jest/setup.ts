import { Dimensions } from 'react-native';

// React Native's own Jest setup says the text size is 200%. Tests run at the
// standard size; one about large text sets its own.
beforeEach(() => {
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 } });
});

// The phone's random ids: Node's here.
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));
