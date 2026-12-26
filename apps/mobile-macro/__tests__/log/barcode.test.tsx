import type { ReactNode } from 'react';
import { act, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, Alert, Linking, type View as RNView } from 'react-native';
import { router } from 'expo-router';
import {
  answer,
  answerAlerts,
  asked,
  button,
  entries,
  hit,
  openApp,
  press,
  savedFoods,
  seed,
  type,
  wait,
} from '../../test/log-kit';

/* Barcode in the real app, with a pretend camera and Open Food Facts. */

jest.mock(
  'expo-secure-store',
  () => jest.requireActual<{ secureStore: object }>('../../test/app').secureStore,
);
jest.mock('../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<{ openDb: () => unknown }>('../../test/app').openDb(),
}));
jest.mock('../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<{ bundledFoods: object }>('../../test/app').bundledFoods,
}));
jest.mock('@macrotracker/native-ui', () => jest.requireActual<{ kit: object }>('../../test/kit').kit);
jest.mock('@expo/ui/community/datetime-picker', () => ({
  __esModule: true,
  default: jest.requireActual<{ DateTimePicker: unknown }>('../../test/log-kit').DateTimePicker,
}));

let mockPermission: { status: string; granted: boolean; canAskAgain: boolean } | null;
const mockRequest = jest.fn();
let mockRead: ((r: { data: string; type: string }) => void) | undefined;
let mockIsDevice = true;
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [mockPermission, mockRequest, () => Promise.resolve(mockPermission)],
  CameraView: (p: { onBarcodeScanned?: typeof mockRead; children?: ReactNode }) => {
    mockRead = p.onBarcodeScanned;
    const { View } = jest.requireActual<{ View: typeof RNView }>('react-native');
    return <View testID="camera" />;
  },
}));
jest.mock('expo-device', () => ({
  get isDevice() {
    return mockIsDevice;
  },
}));

const GRANTED = { status: 'granted', granted: true, canAskAgain: true };
const MILK = '036000291452';
const PRODUCT = '/api/v3/product/';

let say: jest.SpyInstance;
beforeEach(async () => {
  mockPermission = GRANTED;
  mockIsDevice = true;
  mockRead = undefined;
  mockRequest.mockClear();
  answerAlerts('OK');
  say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  await seed({ foods: [{ id: 'milk', name: 'Milk', barcode: `0${MILK}` }] });
});
afterEach(() => jest.restoreAllMocks());

const open = async () => {
  await openApp('/log-food');
  await act(async () => router.push('/barcode'));
  await wait(50);
};
const scan = async (data: string) => {
  await act(async () => mockRead!({ data, type: 'ean13' }));
  await wait(50);
};
const typeNumber = async (digits: string, action = 'Look Up') => {
  // Typed once: a prompt that opens again is canceled.
  let answer: string | null = action;
  jest.spyOn(Alert, 'prompt').mockImplementation((_t, _m, buttons) => {
    const press = (buttons as { text: string; onPress: (t: string) => void }[]).find(
      (b) => b.text === (answer ?? 'Cancel'),
    )!;
    answer = null;
    press.onPress(digits);
  });
  await press('Enter Number');
};

describe('a number', () => {
  it('is looked for on the phone first, in 12 and 13 digits, without going online', async () => {
    await open();
    await scan(MILK);
    expect(screen).toHavePathname('/amount');
    expect(screen.getByLabelText(/^Amount/)).toBeTruthy();
    expect(asked).toEqual([]);
    await act(async () => router.back());
    expect(screen).toHavePathname('/log-food'); // not the camera, still pointed at it
  });

  it('is read once, however often the camera sees it', async () => {
    answer({ [PRODUCT]: () => new Promise(() => undefined) });
    await open();
    await act(async () => {
      const read = mockRead!;
      read({ data: '4006381333931', type: 'ean13' });
      read({ data: '4006381333931', type: 'ean13' });
      read({ data: '96385074', type: 'ean8' });
    });
    expect(asked).toHaveLength(1);
    expect(screen.queryByTestId('camera')).toBeNull();
    expect(screen.getByText('Looking up 4006381333931…')).toBeTruthy();
  });

  it('is found online, entered by hand', async () => {
    answer({ [PRODUCT]: () => Promise.resolve({ body: { product: hit('x', 'Skyr') } }) });
    await open();
    await typeNumber('4006381 333931');
    expect(screen).toHavePathname('/amount');
    await press('Log Food');
    await wait(500);
    expect(await entries()).toHaveLength(1);
    expect(screen).toHavePathname('/');
  });

  it('that isn’t one can be corrected instead of typed again', async () => {
    await open();
    const ask = jest.spyOn(Alert, 'prompt').mockImplementation((_t, _m, buttons) => {
      (buttons as { text: string; onPress: (t: string) => void }[])
        .find((b) => b.text === (ask.mock.calls.length === 1 ? 'Look Up' : 'Cancel'))!
        .onPress('1234567');
    });
    await press('Enter Number');
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1]![4]).toBe('1234567');
  });

  it('that isn’t one is refused', async () => {
    const titles = answerAlerts('OK');
    await open();
    await typeNumber('12ab');
    expect(titles).toEqual(['Not a Barcode Number']);
    expect(screen.getByTestId('camera')).toBeTruthy();
  });

  it('nobody knows leads to New Food with it filled in, and the new food is offered for logging', async () => {
    answer({ [PRODUCT]: () => Promise.resolve({ status: 404, body: { status: 'failure' } }) });
    await open();
    await scan('4006381333931');
    expect(screen.getByText('Not Found')).toBeTruthy();
    expect(say).toHaveBeenCalledWith(
      expect.stringMatching(/^Not Found\. No food has the number 4006381333931/),
    );
    await press('New Food');
    expect(screen).toHavePathname('/foods/new/edit');
    expect(screen).toHaveSearchParams({ id: 'new', barcode: '4006381333931' });
    // Saved under another number: it's still the food that was made.
    await type('Name', 'My Skyr');
    await type('Barcode', '');
    for (const n of ['Calories (kcal)', 'Protein (g)', 'Carbs (g)', 'Fat (g)']) await type(n, '10');
    await press('Save');
    await wait(500);
    expect(screen).toHavePathname('/amount');
    expect(screen.getByLabelText(/^Amount/)).toBeTruthy();
    await press('Log Food');
    await wait(500);
    expect(await entries()).toMatchObject([{ kcal: 10 }]);
    expect((await savedFoods()).map((f) => f.name)).toContain('My Skyr');
  });

  it('stays put when New Food is canceled', async () => {
    answer({ [PRODUCT]: () => Promise.resolve({ status: 404, body: { status: 'failure' } }) });
    await open();
    await scan('4006381333931');
    await press('New Food');
    await act(async () => router.back());
    await wait(50);
    expect(screen).toHavePathname('/barcode');
    expect(button('New Food')).toBeTruthy();
  });

  it('with an incomplete label says what’s missing, and fills in the rest', async () => {
    const product = { product_name: 'Bar', nutriments: { proteins_100g: 9.000001, fat_100g: 3 } };
    answer({ [PRODUCT]: () => Promise.resolve({ body: { product } }) });
    await open();
    await scan('4006381333931');
    expect(screen.getByText(/doesn’t have its calories and carbs/)).toBeTruthy();
    await press('New Food');
    expect(screen.getByDisplayValue('Bar')).toBeTruthy();
    expect(screen.getByLabelText('Protein (g)').props.value).toBe('9');
    expect(screen.getByLabelText('Calories (kcal)').props.value).toBe('');
  });

  it('without an answer says why, and can be tried again', async () => {
    await open();
    await scan('4006381333931');
    expect(screen.getByText(/You’re offline/)).toBeTruthy();
    expect(say).toHaveBeenLastCalledWith(expect.stringMatching(/You’re offline/));
    answer({ [PRODUCT]: () => Promise.resolve({ status: 500 }) });
    await press('Try Again');
    expect(screen.getByText(/isn’t working right now/)).toBeTruthy();
    await press('Scan Again');
    expect(screen.getByTestId('camera')).toBeTruthy();
  });
});

describe('the camera', () => {
  it('is asked for once when nobody has yet', async () => {
    mockPermission = { status: 'undetermined', granted: false, canAskAgain: true };
    await open();
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('camera')).toBeNull();
    expect(button('Enter Number')).toBeTruthy();
  });

  it('denied, there’s a way to Settings', async () => {
    mockPermission = { status: 'denied', granted: false, canAskAgain: false };
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await open();
    expect(screen.getByText('Camera Access Is Off')).toBeTruthy();
    expect(mockRequest).not.toHaveBeenCalled();
    await press('Open Settings');
    expect(settings).toHaveBeenCalled();
    expect(button('Enter Number')).toBeTruthy();
  });

  it('missing, it says so instead of showing an empty box', async () => {
    mockIsDevice = false;
    await open();
    expect(screen.getByText('No Camera')).toBeTruthy();
    expect(button('Enter Number')).toBeTruthy();
  });
});

it('one that wasn’t found can be typed instead', async () => {
  answer({ [PRODUCT]: () => Promise.resolve({ status: 404, body: {} }) });
  await open();
  await scan('4006381333931');
  await typeNumber(MILK);
  expect(screen).toHavePathname('/amount');
});

describe('for the food editor', () => {
  const field = () => screen.getAllByLabelText('Barcode').at(-1)!.props.value as string;

  it('fills in the number and looks nothing up', async () => {
    await openApp('/foods/new/edit');
    await type('Name', 'Oat Drink');
    await press('Scan Barcode');
    expect(screen).toHavePathname('/barcode');
    expect(screen.queryByText(/^Logging/)).toBeNull();
    // One that's a food already: the editor says so, it isn't opened.
    await act(async () => {
      mockRead!({ data: MILK, type: 'ean13' });
      mockRead!({ data: '4006381333931', type: 'ean13' });
    });
    await wait(50);
    expect(screen).toHavePathname('/foods/new/edit');
    expect(field()).toBe(MILK);
    expect(screen.getByLabelText('Name').props.value).toBe('Oat Drink');
    expect(screen.getByText('“Milk” has this barcode already.')).toBeTruthy();
    expect(asked).toEqual([]);
  });

  it('takes a typed number too, and Cancel leaves the field', async () => {
    await openApp('/foods/milk/edit');
    await press('Scan Barcode');
    await press('Cancel');
    expect(field()).toBe(`0${MILK}`);
    await press('Scan Barcode');
    await typeNumber('4006381333931', 'Use Number');
    expect(screen).toHavePathname('/foods/milk/edit');
    expect(field()).toBe('4006381333931');
  });

  it('over a scan that found nothing, and a scan to log is one again after it', async () => {
    answer({ [PRODUCT]: () => Promise.resolve({ status: 404, body: {} }) });
    await open();
    await scan('4006381333931');
    await press('New Food');
    expect(field()).toBe('4006381333931');
    await press('Scan Barcode');
    await scan('5000159484695');
    expect(screen).toHavePathname('/foods/new/edit');
    expect(field()).toBe('5000159484695');
    answerAlerts('Discard Changes');
    await press('Cancel');
    expect(screen).toHavePathname('/barcode');
    await press('Scan Again');
    await scan(MILK);
    expect(screen).toHavePathname('/amount');
  });
});
