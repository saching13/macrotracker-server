import { apple } from '@macrotracker/design-tokens';
import {
  AppButton,
  AppText,
  ErrorText,
  HeaderActions,
  ProgressBar,
  useAppTheme,
} from '@macrotracker/native-ui';
import { Stack, useIsFocused } from 'expo-router';
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import { AccessibilityInfo, BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { BottomBar } from '../log/bar-page';
import { useAnnounce } from '../ui/announce';

type Heading = ComponentRef<typeof View>;

/** The flow a question is in: its step, and how to bring a new question into view. */
const Flow = createContext<{ step: number; show: (heading: Heading | null) => void } | null>(null);

/**
 * Setup, a goal or a program, one question a screen: how far along it is, the
 * question (a `Question`), and one button that stays at the bottom. The steps
 * and answers are the caller's; so is asking before unsaved answers are lost
 * (`useUnsavedChanges`), since a sheet can also be swiped away.
 */
export function FlowScreen({
  title,
  step,
  steps,
  onBack,
  onClose,
  button,
  onButton,
  disabled = false,
  busy = false,
  error = null,
  secondary,
  children,
}: {
  title: string;
  /** From 1. */
  step: number;
  steps: number;
  /** To the question before; null on the first. The phone's back button does the same, or closes. */
  onBack: (() => void) | null;
  onClose: () => void;
  button: string;
  onButton: () => void;
  /** This question isn't answered yet: only `button` is off. */
  disabled?: boolean;
  /** It's being saved: nothing here can be used. */
  busy?: boolean;
  /** Why saving failed. */
  error?: string | null;
  /** Another way on, under the button. */
  secondary?: { title: string; onPress: () => void };
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  const focused = useIsFocused();
  useAnnounce(error);

  // Two taps can come before the first one's change is drawn. From a tap until
  // the next drawing, which `redraw` makes sure comes, nothing else counts.
  const tapped = useRef(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    tapped.current = false;
  });
  const once = (act: () => void) => () => {
    if (busy || tapped.current) return;
    tapped.current = true;
    redraw();
    act();
  };

  useEffect(() => {
    if (!focused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      once(onBack ?? onClose)();
      return true;
    });
    return () => sub.remove();
  });

  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // The page's offset at the top, where the first drag starts: on iOS it's
  // negative, by the height of the bar over the page.
  const top = useRef<number | null>(null);
  const opened = useRef(false);
  const show = useCallback((heading: Heading | null) => {
    // The system itself moves screen readers to a sheet that opens.
    if (!opened.current) {
      opened.current = true;
      return;
    }
    if (top.current !== null) scroll.current?.scrollTo({ y: top.current, animated: false });
    if (heading) AccessibilityInfo.sendAccessibilityEvent(heading, 'focus');
  }, []);
  const flow = useMemo(() => ({ step, show }), [step, show]);

  return (
    <>
      <Stack.Screen options={{ title, headerBackVisible: false }} />
      {onBack ? (
        <HeaderActions
          placement="left"
          actions={[{ icon: 'back', label: 'Back', disabled: busy, onPress: once(onBack) }]}
        />
      ) : null}
      <HeaderActions actions={[{ icon: 'close', label: 'Close', disabled: busy, onPress: once(onClose) }]} />
      <View style={[styles.fill, { backgroundColor: colors.groupedBackground }]}>
        <ScrollView
          ref={scroll}
          style={styles.fill}
          contentContainerStyle={styles.page}
          contentInsetAdjustmentBehavior="automatic"
          // Without it iOS won't scroll to a negative offset.
          scrollToOverflowEnabled
          onScrollBeginDrag={(e) => {
            top.current ??= e.nativeEvent.contentOffset.y;
          }}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
        >
          <View accessible accessibilityLabel={`Step ${step} of ${steps}`} style={styles.progress}>
            <ProgressBar share={step / steps} />
          </View>
          <Flow value={flow}>{children}</Flow>
        </ScrollView>
        <BottomBar>
          <ErrorText>{error}</ErrorText>
          <AppButton title={button} disabled={disabled || busy} onPress={once(onButton)} />
          {secondary ? (
            <AppButton
              title={secondary.title}
              kind="plain"
              disabled={busy}
              onPress={once(secondary.onPress)}
            />
          ) : null}
        </BottomBar>
      </View>
    </>
  );
}

/** One question and what answers it. In a flow, a new one comes into view and screen readers move to it. */
export function Question({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children: ReactNode;
}) {
  const flow = useContext(Flow);
  const heading = useRef<Heading>(null);
  const { step, show } = flow ?? {};
  useEffect(() => show?.(heading.current), [title, step, show]);
  return (
    <View style={styles.question}>
      <View style={styles.words}>
        <View ref={heading} accessible accessibilityRole="header" accessibilityLabel={title}>
          <AppText variant="title2">{title}</AppText>
        </View>
        {detail ? <AppText color="secondaryLabel">{detail}</AppText> : null}
      </View>
      {children}
    </View>
  );
}

const { margin } = apple.metrics;
const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { padding: margin, paddingBottom: margin * 2, gap: 24 },
  progress: { paddingHorizontal: margin },
  question: { gap: 24 },
  words: { paddingHorizontal: margin, gap: 6 },
});
