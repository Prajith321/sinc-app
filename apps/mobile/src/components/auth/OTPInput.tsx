import React, { forwardRef, useState } from 'react';
import { TextInput, View, type TextInputInstance } from 'react-native';
import { AppText } from '@/components/ui';
import { authTokens, useTheme } from '@/theme';

export const CODE_LENGTH = 6;

/**
 * Six boxes drawn over one real text field, so typing, deleting, pasting and the keyboard's
 * "code from Messages / Mail" suggestion all work the way the phone does them.
 */
export const OTPInput = forwardRef<TextInputInstance, { value: string; onChange: (code: string) => void; error?: boolean; disabled?: boolean }>(function OTPInput({ value, onChange, error, disabled }, ref) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View>
      <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', gap: t.space[2] }}>
        {Array.from({ length: CODE_LENGTH }, (_, i) => {
          const next = focused && i === Math.min(value.length, CODE_LENGTH - 1);
          return (
            <View
              key={i}
              style={{
                flex: 1,
                height: authTokens.codeBoxHeight,
                borderRadius: t.radius.md,
                borderWidth: next ? 2 : 1,
                borderColor: error ? t.c.danger : next ? t.c.focusRing : value[i] ? t.c.textSecondary : t.c.borderStrong,
                backgroundColor: t.c.bgInput,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <AppText variant="title2" maxFontSizeMultiplier={1.2} style={{ fontVariant: ['tabular-nums'] }}>
                {value[i] ?? ''}
              </AppText>
            </View>
          );
        })}
      </View>
      <TextInput
        ref={ref}
        value={value}
        onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, CODE_LENGTH))}
        editable={!disabled}
        autoFocus
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        accessibilityLabel={`${CODE_LENGTH}-digit code`}
        caretHidden
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        // Longer than the code, so "123 456" can be pasted.
        maxLength={CODE_LENGTH + 6}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, color: 'transparent', backgroundColor: 'transparent', fontSize: 1 }}
      />
    </View>
  );
});
