import React from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  useFonts,
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { AuthProvider, useAuth } from '@/providers/AuthProvider';
import { QueryProvider } from '@/providers/QueryProvider';
import { ModerationProvider } from '@/providers/ModerationProvider';
import { ToastProvider, useToast } from '@/providers/ToastProvider';
import { AppearanceProvider, AppearanceSync } from '@/providers/AppearanceProvider';
import { useTheme } from '@/theme';
import { ConfigMissing } from '@/components/ConfigMissing';
import { Opening, type OpeningKind } from '@/components/Opening';
import { env } from '@/lib/env';

SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ fade: true, duration: 250 });

function RootNavigator() {
  const { session, isLoading, isSignedIn, onboarding, sessionExpired, clearSessionExpired } = useAuth();
  const accountId = session?.user?.id ?? null;
  const t = useTheme();
  const toast = useToast();

  // The opening hides the system splash as soon as it has something to show.
  const [opening, setOpening] = React.useState<OpeningKind>('reading');
  const covered = opening !== 'gone';

  React.useEffect(() => {
    if (!sessionExpired) return;
    toast('Your session expired. Log in again', 'error');
    clearSessionExpired();
  }, [sessionExpired, clearSessionExpired, toast]);

  return (
    <>
      <AppearanceSync userId={accountId} />
      <StatusBar style={t.name === 'dark' && opening !== 'film' ? 'light' : 'dark'} />
      {!isLoading && (
        <View style={{ flex: 1 }} importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={covered}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: t.c.bgApp },
              animation: 'default',
            }}
          >
            <Stack.Protected guard={isSignedIn && !onboarding}>
              <Stack.Screen name="(app)" />
            </Stack.Protected>
            <Stack.Protected guard={isSignedIn && !!onboarding}>
              <Stack.Screen name="onboarding" />
            </Stack.Protected>
            <Stack.Protected guard={!isSignedIn}>
              <Stack.Screen name="(auth)" />
            </Stack.Protected>
          </Stack>
        </View>
      )}
      {covered && <Opening kind={opening} onKind={setOpening} ready={!isLoading} />}
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  if (!fontsLoaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppearanceProvider>
      <SafeAreaProvider>
        {env.isConfigured ? (
          <QueryProvider>
            <AuthProvider>
              <ToastProvider>
                <ModerationProvider>
                  <RootNavigator />
                </ModerationProvider>
              </ToastProvider>
            </AuthProvider>
          </QueryProvider>
        ) : (
          <ConfigMissing />
        )}
      </SafeAreaProvider>
      </AppearanceProvider>
    </GestureHandlerRootView>
  );
}
