import React, { useEffect } from 'react';
import { KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText, Button, IconButton, PressableScale } from '@/components/ui';
import { authTokens, useTheme } from '@/theme';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

/** Email, name, birthday, username, password, terms, confirm. */
export const SIGN_UP_STEPS = 7;

/** Thin bar showing how far through sign-up the member is. */
export function ProgressIndicator({ step, total = SIGN_UP_STEPS }: { step: number; total?: number }) {
  const t = useTheme();
  const reduce = useReducedMotion();
  // Starts where the previous screen's bar ended, so it reads as one bar growing.
  const filled = useSharedValue(reduce ? step / total : (step - 1) / total);
  useEffect(() => {
    filled.set(withTiming(step / total, { duration: t.motion.durationSlow, easing: EASE_OUT }));
  }, [filled, step, total, t.motion.durationSlow]);
  const fill = useAnimatedStyle(() => ({ width: `${filled.get() * 100}%` }));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${step} of ${total}`}
      accessibilityValue={{ min: 0, max: total, now: step }}
      style={{ height: 4, borderRadius: 2, backgroundColor: t.c.border, overflow: 'hidden' }}
    >
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 2, backgroundColor: t.c.brand }, fill]} />
    </View>
  );
}

export function AuthenticationHeader({ onBack, step }: { onBack?: () => void; step?: number }) {
  const t = useTheme();
  return (
    <View style={{ height: authTokens.headerHeight, flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.space[2] }}>
      <View style={{ width: t.touch.comfortable }}>{onBack ? <IconButton icon="arrow-back" label="Back" variant="plain" size={t.touch.comfortable} onPress={onBack} /> : null}</View>
      <View style={{ flex: 1, paddingHorizontal: t.space[6] }}>{step ? <ProgressIndicator step={step} /> : null}</View>
      <View style={{ width: t.touch.comfortable }} />
    </View>
  );
}

/** The quiet link at the foot of a screen, e.g. "I already have an account". */
export function AuthenticationFooter({ label, onPress }: { label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <PressableScale onPress={onPress} accessibilityRole="link" accessibilityLabel={label} style={{ alignSelf: 'center', minHeight: t.touch.comfortable, justifyContent: 'center', paddingHorizontal: t.space[4] }}>
      <AppText variant="bodyStrong" tone="brand" style={{ textAlign: 'center' }}>
        {label}
      </AppText>
    </PressableScale>
  );
}

type AuthButtonProps = { title: string; onPress: () => void; loading?: boolean; disabled?: boolean };

export function PrimaryButton(props: AuthButtonProps) {
  const t = useTheme();
  return <Button {...props} size="lg" style={{ height: authTokens.buttonHeight, borderRadius: t.radius.full }} />;
}

export function SecondaryButton(props: AuthButtonProps) {
  const t = useTheme();
  return <Button {...props} size="lg" variant="outline" style={{ height: authTokens.buttonHeight, borderRadius: t.radius.full }} />;
}

/** Goes back, or to the start when a link opened this screen directly. */
export const backOr = (fallback: '/welcome' | '/sign-in') => () => (router.canGoBack() ? router.back() : router.replace(fallback));

/** One question per screen: back arrow, heading, short explanation, the input, one main button, a footer link. */
export function AuthScreen({
  title,
  subtitle,
  onBack,
  step,
  children,
  footer,
}: {
  title: string;
  subtitle?: React.ReactNode;
  onBack?: () => void;
  step?: number;
  children: React.ReactNode;
  footer?: { label: string; onPress: () => void };
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: t.c.bgApp }}>
      <View style={{ paddingTop: insets.top }}>
        <AuthenticationHeader onBack={onBack} step={step} />
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentContainerStyle={{ flexGrow: 1, width: '100%', maxWidth: authTokens.maxWidth, alignSelf: 'center', paddingHorizontal: t.space[5], paddingTop: t.space[3], paddingBottom: Math.max(insets.bottom, t.space[4]) }}
      >
        <View style={{ gap: t.space[2], marginBottom: t.space[6] }}>
          <AppText variant="title1" accessibilityRole="header">
            {title}
          </AppText>
          {subtitle ? <AppText tone="secondary">{subtitle}</AppText> : null}
        </View>
        <View style={{ gap: t.space[4] }}>{children}</View>
        {footer ? (
          <View style={{ flexGrow: 1, justifyContent: 'flex-end', paddingTop: t.space[6] }}>
            <AuthenticationFooter {...footer} />
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
