import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, View } from 'react-native';
import { AppText, PressableScale, type IconName } from '@/components/ui';
import { authTokens, useTheme } from '@/theme';

/** A way to sign up or log in: Google, or email. */
export function SocialAuthenticationButton({ icon, title, onPress, loading, disabled }: { icon: IconName; title: string; onPress: () => void; loading?: boolean; disabled?: boolean }) {
  const t = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
      bg={t.c.bgCard}
      pressedBg={t.c.bgCardHover}
      style={{ minHeight: authTokens.buttonHeight, flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.space[4], borderRadius: t.radius.full, borderWidth: 1, borderColor: t.c.borderStrong, opacity: disabled ? 0.5 : 1 }}
    >
      <View style={{ width: 28 }}>{loading ? <ActivityIndicator size="small" color={t.c.textSecondary} /> : <Ionicons name={icon} size={authTokens.iconSize} color={t.c.textPrimary} />}</View>
      <AppText variant="bodyStrong" style={{ flex: 1, textAlign: 'center' }}>
        {title}
      </AppText>
      <View style={{ width: 28 }} />
    </PressableScale>
  );
}
