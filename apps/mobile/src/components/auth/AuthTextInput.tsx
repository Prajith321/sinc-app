import React, { forwardRef, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import Animated, { Easing, FadeIn, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { passwordChecks, passwordStrength, type PasswordStrength } from '@sinc/shared';
import { AppText, type IconName } from '@/components/ui';
import { authTokens, fonts, textStyle, useTheme } from '@/theme';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const LABEL_RISE = 11;

export type FieldTone = 'error' | 'success' | 'info';

/** The line under a field. Read aloud by screen readers when it changes. */
export function ValidationMessage({ message, tone = 'error' }: { message?: string | null; tone?: FieldTone }) {
  const t = useTheme();
  if (!message) return null;
  return (
    <Animated.View key={tone} entering={FadeIn.duration(150)} accessibilityLiveRegion="polite" style={{ paddingHorizontal: t.space[1] }}>
      <AppText variant="footnote" tone={tone === 'error' ? 'danger' : tone === 'success' ? 'success' : 'secondary'}>
        {message}
      </AppText>
    </Animated.View>
  );
}

function FieldButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({ width: t.touch.min, height: t.touch.min, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
    >
      <Ionicons name={icon} size={authTokens.iconSize} color={t.c.textSecondary} />
    </Pressable>
  );
}

export interface AuthTextInputProps extends Omit<TextInputProps, 'value'> {
  label: string;
  value: string;
  error?: string | null;
  /** Under the field while there is no error. */
  message?: string | null;
  messageTone?: FieldTone;
  /** The mark at the end of the field. An error always shows its own. */
  status?: 'busy' | 'ok' | null;
  clearable?: boolean;
  /** Drawn at the end of the field, e.g. the show password button. */
  trailing?: React.ReactNode;
}

/** Outlined field. The label sits inside it and moves up once there is something to read. */
export const AuthTextInput = forwardRef<TextInputInstance, AuthTextInputProps>(function AuthTextInput(
  { label, value, error, message, messageTone = 'info', status, clearable, trailing, onFocus, onBlur, onChangeText, ...rest },
  ref,
) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const [focused, setFocused] = useState(false);
  const raised = focused || value.length > 0;
  const lift = useSharedValue(raised ? 1 : 0);
  useEffect(() => {
    lift.set(reduce ? (raised ? 1 : 0) : withTiming(raised ? 1 : 0, { duration: t.motion.durationFast, easing: EASE_OUT }));
  }, [lift, raised, reduce, t.motion.durationFast]);
  const labelStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -LABEL_RISE * lift.get() }, { scale: 1 - 0.2 * lift.get() }] }));

  return (
    <View style={{ gap: t.space[1.5] }}>
      <View
        style={{
          minHeight: authTokens.inputHeight,
          flexDirection: 'row',
          alignItems: 'center',
          borderRadius: t.radius.lg,
          borderWidth: 1,
          borderColor: error ? t.c.danger : focused ? t.c.textSecondary : t.c.borderStrong,
          backgroundColor: t.c.bgInput,
          paddingLeft: t.space[4],
          paddingRight: t.space[2],
        }}
      >
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, transformOrigin: 'left center' }, labelStyle]}>
            <AppText variant="callout" tone="secondary" numberOfLines={1} maxFontSizeMultiplier={1.2} accessible={false} style={{ fontFamily: fonts.regular }}>
              {label}
            </AppText>
          </Animated.View>
          <TextInput
            ref={ref}
            value={value}
            onChangeText={onChangeText}
            accessibilityLabel={label}
            accessibilityHint={error ?? undefined}
            selectionColor={t.c.brandBright}
            maxFontSizeMultiplier={1.2}
            {...rest}
            onFocus={(e) => {
              setFocused(true);
              onFocus?.(e);
            }}
            onBlur={(e) => {
              setFocused(false);
              onBlur?.(e);
            }}
            style={[textStyle('callout'), { lineHeight: undefined, fontFamily: fonts.regular, color: t.c.textPrimary, minHeight: authTokens.inputHeight - 2, paddingTop: 22, paddingBottom: 6, paddingHorizontal: 0 }]}
          />
        </View>
        {clearable && value && focused && !status ? <FieldButton icon="close-circle" label={`Clear ${label.toLowerCase()}`} onPress={() => onChangeText?.('')} /> : null}
        {trailing}
        {error ? (
          <Ionicons name="alert-circle-outline" size={authTokens.iconSize} color={t.c.danger} style={{ marginHorizontal: t.space[2] }} />
        ) : status === 'busy' ? (
          <ActivityIndicator size="small" color={t.c.textSecondary} style={{ marginHorizontal: t.space[2] }} />
        ) : status === 'ok' ? (
          <Animated.View entering={FadeIn.duration(150)} style={{ marginHorizontal: t.space[2] }}>
            <Ionicons name="checkmark-circle" size={authTokens.iconSize} color={t.c.success} />
          </Animated.View>
        ) : null}
      </View>
      <ValidationMessage message={error || message} tone={error ? 'error' : messageTone} />
    </View>
  );
});

export const PasswordInput = forwardRef<TextInputInstance, Omit<AuthTextInputProps, 'secureTextEntry' | 'trailing'>>(function PasswordInput(props, ref) {
  const [hidden, setHidden] = useState(true);
  return (
    <AuthTextInput
      ref={ref}
      autoCapitalize="none"
      autoCorrect={false}
      {...props}
      secureTextEntry={hidden}
      trailing={<FieldButton icon={hidden ? 'eye-off-outline' : 'eye-outline'} label={hidden ? 'Show password' : 'Hide password'} onPress={() => setHidden((h) => !h)} />}
    />
  );
});

const STRENGTH: Record<PasswordStrength, { label: string; bars: number }> = {
  weak: { label: 'Not strong enough yet', bars: 1 },
  good: { label: 'Good password', bars: 2 },
  strong: { label: 'Strong password', bars: 3 },
};

/** The rules, ticked off while the member types, and how strong the result is. */
export function PasswordRules({ password }: { password: string }) {
  const t = useTheme();
  const { label, bars } = STRENGTH[passwordStrength(password)];
  const color = bars === 1 ? t.c.warning : t.c.success;
  return (
    <View style={{ gap: t.space[3], paddingHorizontal: t.space[1] }}>
      <View style={{ gap: t.space[2] }}>
        {passwordChecks(password).map((check) => (
          <View key={check.label} accessible accessibilityLabel={`${check.label}: ${check.met ? 'done' : 'not yet'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
            <Ionicons name={check.met ? 'checkmark-circle' : 'ellipse-outline'} size={18} color={check.met ? t.c.success : t.c.textMuted} />
            <AppText variant="footnote" tone={check.met ? 'primary' : 'secondary'} style={{ flex: 1 }}>
              {check.label}
            </AppText>
          </View>
        ))}
      </View>
      {password ? (
        <View style={{ gap: t.space[1.5] }}>
          <View style={{ flexDirection: 'row', gap: t.space[1] }}>
            {[1, 2, 3].map((bar) => (
              <View key={bar} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: bar <= bars ? color : t.c.border }} />
            ))}
          </View>
          <AppText variant="footnote" tone="secondary" accessibilityLiveRegion="polite">
            {label}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}
