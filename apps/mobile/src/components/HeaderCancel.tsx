import React from 'react';
import { Pressable } from 'react-native';
import { router } from 'expo-router';
import { AppText } from './ui';
import { useTheme } from '@/theme';

/** Closes the current screen, or goes Home when nothing is underneath it. */
export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** Header button for modal screens. iOS shows no back button on those, so without it there is no visible way out. */
export function HeaderCancel() {
  const t = useTheme();
  return (
    <Pressable
      onPress={goBack}
      accessibilityRole="button"
      accessibilityLabel="Cancel and go back"
      style={({ pressed }) => ({ minWidth: t.touch.min, minHeight: t.touch.min, justifyContent: 'center', paddingRight: t.space[3], opacity: pressed ? 0.6 : 1 })}
    >
      <AppText variant="bodyStrong" tone="brand">
        Cancel
      </AppText>
    </Pressable>
  );
}
