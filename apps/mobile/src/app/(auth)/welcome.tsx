import React from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText } from '@/components/ui';
import { BrandLogo } from '@/components/BrandLogo';
import { PrimaryButton, SecondaryButton } from '@/components/auth/AuthScreen';
import { env } from '@/lib/env';
import { authTokens, useTheme } from '@/theme';

export default function Welcome() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: t.c.bgApp }}
      contentContainerStyle={{ flexGrow: 1, width: '100%', maxWidth: authTokens.maxWidth, alignSelf: 'center', paddingHorizontal: t.space[5], paddingTop: insets.top + t.space[6], paddingBottom: Math.max(insets.bottom, t.space[4]) + t.space[2] }}
    >
      <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: t.space[8] }}>
        <BrandLogo size={120} wordmark={false} />
      </View>
      <View style={{ gap: t.space[8] }}>
        <View style={{ gap: t.space[2] }}>
          <AppText variant="display" accessibilityRole="header" maxFontSizeMultiplier={1.3}>
            Welcome to SINC
          </AppText>
          <AppText variant="callout" tone="secondary">
            Where ambition finds its people.
          </AppText>
        </View>
        <View style={{ gap: t.space[3] }}>
          <PrimaryButton title="Create new account" onPress={() => router.push(env.googleSignIn ? '/sign-up' : '/sign-up/email')} />
          <SecondaryButton title="Log in" onPress={() => router.push('/sign-in')} />
        </View>
      </View>
    </ScrollView>
  );
}
