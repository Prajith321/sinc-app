import React from 'react';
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
import { env } from '@/lib/env';

SplashScreen.preventAutoHideAsync().catch(() => {});

function RootNavigator() {
  const { session, isLoading, isSignedIn, onboarding, sessionExpired, clearSessionExpired } = useAuth();
  const accountId = session?.user?.id ?? null;
  const t = useTheme();
  const toast = useToast();

  React.useEffect(() => {
    if (!isLoading) SplashScreen.hideAsync().catch(() => {});
  }, [isLoading]);

  React.useEffect(() => {
    if (!sessionExpired) return;
    toast('Your session expired. Log in again', 'error');
    clearSessionExpired();
  }, [sessionExpired, clearSessionExpired, toast]);

  if (isLoading) return null;

  return (
    <>
      <AppearanceSync userId={accountId} />
      <StatusBar style={t.name === 'dark' ? 'light' : 'dark'} />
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
