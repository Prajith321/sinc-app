import React from 'react';
import { View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { cleanUsername } from '@sinc/shared';
import { AppText, PressableScale } from '@/components/ui';
import type { useUsername } from '@/hooks/useUsername';
import { useTheme } from '@/theme';
import { AuthTextInput } from './AuthTextInput';

/** Free usernames to pick with one tap. Every one was checked with the database just now. */
export function UsernameSuggestions({ ideas, onPick }: { ideas: string[]; onPick: (username: string) => void }) {
  const t = useTheme();
  if (!ideas.length) return null;
  return (
    <Animated.View entering={FadeIn.duration(200)} style={{ gap: t.space[1] }}>
      <AppText variant="footnote" tone="secondary" style={{ paddingHorizontal: t.space[1] }}>
        These are available
      </AppText>
      <View>
        {ideas.map((idea) => (
          <PressableScale
            key={idea}
            onPress={() => {
              Haptics.selectionAsync().catch(() => undefined); // no haptics on this device
              onPick(idea);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Use ${idea}`}
            pressedBg={t.c.bgCardHover}
            scaleTo={1}
            style={{ flexDirection: 'row', alignItems: 'center', minHeight: t.touch.comfortable, paddingHorizontal: t.space[1], gap: t.space[3], borderRadius: t.radius.sm }}
          >
            <AppText variant="callout" numberOfLines={1} style={{ flex: 1 }}>
              {idea}
            </AppText>
            <Ionicons name="add-circle-outline" size={22} color={t.x.accent} />
          </PressableScale>
        ))}
      </View>
    </Animated.View>
  );
}

export function UsernameInput({ value, onChange, check, onSubmit }: { value: string; onChange: (username: string) => void; check: ReturnType<typeof useUsername>; onSubmit?: () => void }) {
  const t = useTheme();
  const bad = check.state === 'invalid' || check.state === 'taken' || check.state === 'failed';
  return (
    <View style={{ gap: t.space[4] }}>
      <AuthTextInput
        label="Username"
        value={value}
        onChangeText={(v) => onChange(cleanUsername(v))}
        error={bad ? check.message : null}
        message={check.state === 'idle' ? 'Use 3 to 30 letters, numbers or underscores.' : check.message}
        messageTone={check.state === 'available' ? 'success' : 'info'}
        status={check.state === 'checking' ? 'busy' : check.state === 'available' ? 'ok' : null}
        clearable
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username-new"
        textContentType="username"
        maxLength={31}
        returnKeyType={onSubmit ? 'next' : 'done'}
        submitBehavior={onSubmit ? 'submit' : 'blurAndSubmit'}
        onSubmitEditing={onSubmit}
      />
      <UsernameSuggestions ideas={check.ideas} onPick={onChange} />
    </View>
  );
}
