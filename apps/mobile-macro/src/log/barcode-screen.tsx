import { AppButton, AppText, HeaderActions, Page, useAppTheme, useTextPrompt } from '@macrotracker/native-ui';
import type { OffMissing } from '@macrotracker/shared';
import { type BarcodeType, CameraView, useCameraPermissions } from 'expo-camera';
import * as Device from 'expo-device';
import { useIsFocused, useRouter } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, StyleSheet, View } from 'react-native';
import { useFoodByBarcode } from '../data/hooks';
import { useMacroData } from '../data/provider';
import { useNewFood } from '../foods/new-food';
import { routes, useLogParams } from '../navigation/routes';
import { OFF_CREDIT, offFailureText, offFoodInput, offPartInput } from '../off/food';
import { useOffLookup } from '../off/hooks';
import { DataNotice } from '../ui/data-notice';
import { useAnnounce } from '../ui/announce';
import { BottomBar } from './bar-page';
import { LoggingTo } from './notes';
import { useBarcodeReader } from './read-barcode';

/** What food packages carry. iOS calls a UPC-A code `ean13`, so nothing here looks at the type. */
const TYPES: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e'];

/** The digits of a barcode, or null when it can't be one. */
const digitsOf = (text: string): string | null => {
  const digits = text.replace(/[\s-]/g, '');
  return /^\d{8,14}$/.test(digits) ? digits : null;
};

/** Reads a package's barcode, or takes its number, and opens the food it's on, or gives a form the number. */
export function BarcodeScreen() {
  const router = useRouter();
  const open = useMacroData() !== null;
  const reader = useBarcodeReader();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View style={styles.fill}>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: back }]} />
      {open ? (
        <Scanner
          onNumber={
            reader &&
            ((digits) => {
              reader(digits);
              back();
            })
          }
        />
      ) : (
        <DataNotice />
      )}
    </View>
  );
}

function Scanner({ onNumber }: { onNumber: ((digits: string) => void) | null }) {
  const router = useRouter();
  const log = useLogParams();
  const focused = useIsFocused();
  const { prompt, element } = useTextPrompt();
  const [code, setCode] = useState<string | null>(null);
  // The camera reads the same code many times a second: only the first counts.
  const reading = useRef(false);
  const food = useFoodByBarcode(code ?? '');
  // This phone first, whichever way the number is written; Open Food Facts only when it isn't here.
  const { lookup, retry } = useOffLookup(code !== null && food === undefined ? code : null);

  const start = (digits: string) => {
    // A form gets one: the camera can read while a number is being typed.
    if (onNumber && reading.current) return;
    reading.current = true;
    if (onNumber) onNumber(digits);
    else setCode(digits);
  };
  const scanAgain = () => {
    reading.current = false;
    setCode(null);
  };
  const enter = async (initial?: string) => {
    const typed = await prompt({
      title: 'Enter Number',
      initial,
      message: 'The digits under the barcode.',
      action: onNumber ? 'Use Number' : 'Look Up',
      keyboardType: 'number-pad',
    });
    if (typed === null) return;
    const digits = digitsOf(typed);
    if (digits) start(digits);
    else {
      // Then again with what was typed: one digit is easier to fix than all of them.
      Alert.alert('Not a Barcode Number', 'A barcode has 8 to 14 digits.', [
        { text: 'OK', onPress: () => void enter(typed) },
      ]);
    }
  };

  const makeFood = useNewFood();
  // The food made from here. It may have been saved with another number, or none.
  const [made, setMade] = useState<string | null>(null);
  const product = lookup && 'status' in lookup && lookup.status === 'found' ? lookup.product : null;
  const left = useRef(false);
  useEffect(() => {
    if (!focused || code === null || left.current) return;
    if (made) router.replace(routes.amount({ food: made }, log));
    else if (food) router.replace(routes.amount({ food: food.id }, log));
    else if (product) router.replace(routes.amount({ product: offFoodInput(product) }, log));
    else return;
    left.current = true;
  }, [focused, code, made, food, product, router, log]);

  const newFood = (found?: Parameters<typeof offPartInput>[0]) =>
    makeFood({ barcode: code!, found: found ? offPartInput(found) : null }, setMade);

  let body: ReactNode;
  let buttons: ReactNode = null;
  if (code === null) {
    body = <Camera active={focused} onRead={(digits) => !reading.current && start(digits)} />;
  } else if (!lookup || 'state' in lookup) {
    if (lookup?.state === 'failed') {
      body = (
        <Message title="No Answer">
          {`${offFailureText(lookup.why)} The number ${code} isn’t on this phone.`}
        </Message>
      );
      buttons = (
        <>
          <AppButton title="Try Again" onPress={retry} />
          <AppButton title="New Food" kind="tinted" onPress={() => newFood()} />
        </>
      );
    } else {
      body = (
        <View style={styles.center}>
          <ActivityIndicator accessibilityLabel="Looking it up" />
          <AppText color="secondaryLabel">{`Looking up ${code}…`}</AppText>
        </View>
      );
    }
  } else if (lookup.status === 'not_found') {
    body = (
      <Message title="Not Found">
        {`No food has the number ${code}, on this phone or in Open Food Facts. Make it from the label, and the number is saved with it.`}
      </Message>
    );
    buttons = <AppButton title="New Food" onPress={() => newFood()} />;
  } else if (lookup.status === 'incomplete') {
    const { found, missing } = lookup;
    body = (
      <Message title={found.name ?? 'Incomplete Label'} footer={OFF_CREDIT}>
        {`Open Food Facts doesn’t have its ${listed(missing)}. Add what’s missing from the label; the rest is filled in.`}
      </Message>
    );
    buttons = <AppButton title="New Food" onPress={() => newFood(found)} />;
  } else {
    body = <View style={styles.fill} />; // found: Amount is opening
  }
  return (
    <>
      {onNumber ? null : <LoggingTo log={log} />}
      <View style={styles.fill}>{body}</View>
      <BottomBar>
        {buttons}
        {code !== null ? <AppButton title="Scan Again" kind="tinted" onPress={scanAgain} /> : null}
        <AppButton title="Enter Number" kind="tinted" onPress={() => void enter()} />
      </BottomBar>
      {element}
    </>
  );
}

/** "calories, carbs and fat" */
const listed = (m: readonly OffMissing[]) =>
  m.length < 2 ? (m[0] ?? 'numbers') : `${m.slice(0, -1).join(', ')} and ${m.at(-1)}`;

function Message({ title, footer, children }: { title: string; footer?: string; children: string }) {
  useAnnounce(`${title}. ${children}`);
  return (
    <Page>
      <View style={styles.message}>
        <AppText variant="title2" accessibilityRole="header">
          {title}
        </AppText>
        <AppText>{children}</AppText>
        {footer ? (
          <AppText variant="footnote" color="secondaryLabel">
            {footer}
          </AppText>
        ) : null}
      </View>
    </Page>
  );
}

/**
 * The camera, or why there's none. Without permission the camera's own view is
 * only an empty box, so what to show comes from the permission's state.
 */
function Camera({ active, onRead }: { active: boolean; onRead: (digits: string) => void }) {
  const { colors } = useAppTheme();
  const [permission, request, check] = useCameraPermissions();
  const [broken, setBroken] = useState(false);
  const asked = useRef(false);
  const ask = permission?.status === 'undetermined' && permission.canAskAgain;
  useEffect(() => {
    if (!ask || asked.current) return;
    asked.current = true;
    void request();
  }, [ask, request]);
  // Allowed in Settings, and back.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void check();
    });
    return () => sub.remove();
  }, [check]);

  if (!permission) return <View style={styles.fill} />;
  if (broken || (permission.granted && !Device.isDevice)) {
    return <Message title="No Camera">This device’s camera can’t be used. Enter the number instead.</Message>;
  }
  if (!permission.granted) {
    return (
      <Page>
        <View style={styles.message}>
          <AppText variant="title2" accessibilityRole="header">
            {permission.canAskAgain ? 'Scan With the Camera' : 'Camera Access Is Off'}
          </AppText>
          <AppText>
            {permission.canAskAgain
              ? 'The camera reads the barcodes on packages. You can also enter the number.'
              : 'Allow the camera for MacroTracker in Settings to scan barcodes, or enter the number instead.'}
          </AppText>
        </View>
        {permission.canAskAgain ? (
          <AppButton title="Continue" onPress={() => void request()} />
        ) : (
          <AppButton title="Open Settings" onPress={() => void Linking.openSettings()} />
        )}
      </Page>
    );
  }
  return (
    <View style={styles.fill}>
      {active ? (
        <CameraView
          testID="camera"
          accessibilityLabel="Camera"
          style={styles.fill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: TYPES }}
          onBarcodeScanned={({ data }) => {
            const digits = digitsOf(data);
            if (digits) onRead(digits);
          }}
          onMountError={() => setBroken(true)}
        />
      ) : (
        <View style={styles.fill} />
      )}
      <View style={[styles.hint, { backgroundColor: colors.groupedBackground }]}>
        <AppText style={styles.hintText}>Point the camera at the barcode.</AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 16 },
  message: { gap: 8, paddingHorizontal: 16 },
  hint: { padding: 12 },
  hintText: { textAlign: 'center' },
});
