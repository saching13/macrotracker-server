import type { ColorValue } from 'react-native';
import { View } from 'react-native';
import { useAppTheme } from './theme.tsx';

/** How much of something is done (0–1). Only a picture: say the same in words beside it. */
export function ProgressBar({
  share,
  color,
  height = 8,
}: {
  share: number;
  color?: ColorValue;
  height?: number;
}) {
  const { colors } = useAppTheme();
  const filled = Number.isNaN(share) ? 0 : Math.max(0, Math.min(1, share));
  const shape = { height, borderRadius: height / 2 };
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[shape, { overflow: 'hidden', backgroundColor: colors.fill }]}
    >
      <View
        testID="progress-fill"
        style={[shape, { width: `${filled * 100}%`, backgroundColor: color ?? colors.tint }]}
      />
    </View>
  );
}
