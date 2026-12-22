import { Alert } from 'react-native';

/** The system's confirmation, with the action named on its button. False when canceled or dismissed. */
export function confirm({
  title,
  message,
  action,
  destructive = false,
}: {
  title: string;
  message?: string;
  action: string;
  destructive?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: action, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
