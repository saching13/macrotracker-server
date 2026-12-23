import type { SliderProps } from '@expo/ui/community/slider';
import { View } from 'react-native';

/** Stands in for the system slider: `fireEvent(slider, 'valueChange', 0.5)` drags it. */
export function Slider(props: SliderProps) {
  return <View {...props} />;
}
