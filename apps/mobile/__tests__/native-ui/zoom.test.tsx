import { ZoomView } from '@macrotracker/native-ui';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { WHOLE, zoomed } from '../../../../packages/native-ui/src/zoom-math';

/* Zooming: what moves where, and the gestures on Android, which are the kit's own. */

afterEach(() => jest.restoreAllMocks());

const FRAME = { width: 400, height: 600 };
const middle = { x: 0, y: 0 };

describe('zoomed', () => {
  it('keeps what’s between the fingers there', () => {
    // 50 right of the middle: twice as large it would be at 100, so the rest moves 50 to the left.
    expect(zoomed(WHOLE, 2, { x: 50, y: 0 }, { x: 50, y: 0 }, FRAME)).toEqual({ scale: 2, x: -50, y: 0 });
    const further = zoomed({ scale: 2, x: -50, y: 0 }, 3, { x: 50, y: 0 }, { x: 50, y: 0 }, FRAME);
    expect(further).toEqual({ scale: 3, x: -100, y: 0 });
  });
  it('is never smaller than whole, nor over 4 times', () => {
    expect(zoomed(WHOLE, 0.3, middle, middle, FRAME)).toEqual(WHOLE);
    expect(zoomed(WHOLE, 9, middle, middle, FRAME).scale).toBe(4);
  });
  it('doesn’t move past an edge', () => {
    expect(zoomed(WHOLE, 2, middle, { x: 900, y: -900 }, FRAME)).toEqual({ scale: 2, x: 200, y: -300 });
    expect(zoomed(WHOLE, 1, middle, { x: 90, y: 90 }, FRAME)).toEqual(WHOLE);
  });
});

const zoomView = (active = true) => (
  <ZoomView {...FRAME} active={active} testID="zoom">
    <View testID="photo" />
  </ZoomView>
);
/** A touch event with fingers here, all inside a frame at the screen's corner. */
const touch = (at: [number, number][], timestamp = 0, lifted: [number, number] = at[0]!) => ({
  nativeEvent: {
    touches: at.map(([pageX, pageY]) => ({ pageX, pageY })),
    pageX: lifted[0],
    pageY: lifted[1],
    locationX: lifted[0],
    locationY: lifted[1],
    timestamp,
  },
});
/** `on` is the view with the gestures. */
const tap = async (on: ReturnType<typeof screen.getByTestId>, x: number, y: number, time: number) => {
  await fireEvent(on, 'touchStart', touch([[x, y]], time));
  await fireEvent(on, 'touchEnd', touch([], time + 50, [x, y]));
};

describe('on Android', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'android'));
  const zoom = () => screen.getByTestId('zoom');
  /** Scale and place, as drawn. */
  const drawn = () => {
    const style = StyleSheet.flatten(screen.getByTestId('photo').parent!.props.style) as {
      transform: Record<string, number>[];
    };
    return Object.assign({}, ...style.transform) as Record<string, number>;
  };
  const claims = (at: [number, number][]) =>
    (zoom().props.onStartShouldSetResponderCapture as (e: object) => boolean)(touch(at));
  const pinch = async () => {
    await fireEvent(
      zoom(),
      'responderGrant',
      touch([
        [150, 300],
        [250, 300],
      ]),
    );
    await fireEvent(
      zoom(),
      'responderMove',
      touch([
        [100, 300],
        [300, 300],
      ]),
    );
  };

  it('two fingers zoom; one is left to the pager until then', async () => {
    await render(zoomView());
    expect(claims([[10, 10]])).toBe(false);
    expect(
      claims([
        [10, 10],
        [90, 90],
      ]),
    ).toBe(true);
    await pinch();
    expect(drawn()).toEqual({ scale: 2, translateX: 0, translateY: 0 });
    expect(claims([[10, 10]])).toBe(true);
    // One finger lifted: the other goes on moving it, without a jump.
    await fireEvent(zoom(), 'responderMove', touch([[300, 300]]));
    expect(drawn()).toEqual({ scale: 2, translateX: 0, translateY: 0 });
    await fireEvent(zoom(), 'responderMove', touch([[250, 320]]));
    expect(drawn()).toEqual({ scale: 2, translateX: -50, translateY: 20 });
  });

  it('is whole again once it’s swiped away', async () => {
    const view = await render(zoomView());
    await pinch();
    await view.rerender(zoomView(false));
    expect(drawn()).toEqual({ scale: 1, translateX: 0, translateY: 0 });
  });

  it('a double tap zooms in and out; two slow taps don’t', async () => {
    await render(zoomView());
    await tap(zoom(), 200, 300, 0);
    await tap(zoom(), 200, 300, 900);
    expect(claims([[10, 10]])).toBe(false);
    await tap(zoom(), 200, 300, 1100);
    expect(claims([[10, 10]])).toBe(true);
    await tap(zoom(), 200, 300, 3000);
    await tap(zoom(), 200, 300, 3200);
    expect(claims([[10, 10]])).toBe(false);
  });
});

describe('on iOS', () => {
  it('is the system’s zoom, and a double tap goes in where it was, then out', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const to = jest.fn();
    // The test renderer's scroll view has no such method.
    Object.assign(ScrollView.prototype, { scrollResponderZoomTo: to });
    await render(zoomView());
    const view = screen.getByTestId('zoom');
    expect(view.props.maximumZoomScale).toBe(4);
    const inside = screen.getByTestId('photo').parent!;
    await tap(inside, 200, 300, 0);
    await tap(inside, 200, 300, 200);
    expect(to).toHaveBeenLastCalledWith({ x: 120, y: 180, width: 160, height: 240 });
    await fireEvent.scroll(view, { nativeEvent: { zoomScale: 2.5 } });
    await tap(inside, 200, 300, 2000);
    await tap(inside, 200, 300, 2200);
    expect(to).toHaveBeenLastCalledWith({ x: 0, y: 0, ...FRAME });
  });
});
