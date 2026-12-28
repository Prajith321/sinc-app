import { Stack } from 'expo-router';
import { SignUpDraftProvider } from '@/providers/SignUpDraft';
import { useTheme } from '@/theme';

/** Every screen here has the welcome screen underneath, so Back always leads somewhere. */
export const unstable_settings = { anchor: 'welcome' };

export default function AuthLayout() {
  const t = useTheme();
  return (
    <SignUpDraftProvider>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.c.bgApp } }}>
        <Stack.Screen name="welcome" />
      </Stack>
    </SignUpDraftProvider>
  );
}
