import { Alert } from 'react-native';
import { usePreventRemove } from 'expo-router';

/**
 * Asks before a screen with unsaved input is closed, however it is closed: Cancel, the Android
 * back button or an iOS swipe. Call the returned function before leaving on purpose (after a save).
 */
export function useDiscardGuard(dirty: boolean, { title, body }: { title: string; body: string }) {
  return usePreventRemove(dirty, ({ repeat }) => {
    Alert.alert(title, body, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: repeat },
    ]);
  });
}
