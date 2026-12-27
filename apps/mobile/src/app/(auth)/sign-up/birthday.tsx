import React, { useRef, useState } from 'react';
import { View, type TextInputInstance } from 'react-native';
import { router } from 'expo-router';
import { birthDateProblem, type BirthDateParts } from '@sinc/shared';
import { AuthScreen, PrimaryButton, backOr } from '@/components/auth/AuthScreen';
import { AuthTextInput, ValidationMessage } from '@/components/auth/AuthTextInput';
import { useSignUpDraft } from '@/providers/SignUpDraft';
import { useTheme } from '@/theme';

const PARTS = [
  { key: 'day', label: 'Day', length: 2, flex: 1 },
  { key: 'month', label: 'Month', length: 2, flex: 1.15 },
  { key: 'year', label: 'Year', length: 4, flex: 1.4 },
] as const;

export default function SignUpBirthday() {
  const t = useTheme();
  const { draft, update } = useSignUpDraft();
  const [error, setError] = useState('');
  const fields = useRef<(TextInputInstance | null)[]>([]);
  const { birth } = draft;

  const next = () => {
    const problem = birthDateProblem(birth);
    setError(problem);
    if (!problem) router.push('/sign-up/username');
  };
  const type = (index: number, text: string) => {
    const part = PARTS[index];
    const value = text.replace(/\D/g, '').slice(0, part.length);
    const birthNow: BirthDateParts = { ...birth, [part.key]: value };
    update({ birth: birthNow });
    setError('');
    // Move on once the part is full, or when no second digit could follow (a day of 4 to 9, a month of 2 to 9).
    const full = value.length === part.length || (part.length === 2 && Number(value) > (part.key === 'day' ? 3 : 1));
    if (full && value.length > birth[part.key].length) fields.current[index + 1]?.focus();
  };

  return (
    <AuthScreen
      title="When were you born?"
      subtitle="SINC is for people aged 18 and over. Your date of birth is private and never shown on your profile."
      step={3}
      onBack={backOr('/welcome')}
      footer={{ label: 'I already have an account', onPress: () => router.dismissTo('/sign-in') }}
    >
      <View style={{ gap: t.space[1.5] }}>
        <View style={{ flexDirection: 'row', gap: t.space[2] }}>
          {PARTS.map((part, i) => (
            <View key={part.key} style={{ flex: part.flex }}>
              <AuthTextInput
                ref={(field) => {
                  fields.current[i] = field;
                }}
                label={part.label}
                value={birth[part.key]}
                onChangeText={(text) => type(i, text)}
                onKeyPress={(e) => {
                  // Deleting in an empty box goes back to the one before.
                  if (e.nativeEvent.key === 'Backspace' && !birth[part.key]) fields.current[i - 1]?.focus();
                }}
                autoFocus={i === 0}
                keyboardType="number-pad"
                maxLength={part.length}
                autoComplete={`birthdate-${part.key}`}
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => (i < 2 ? fields.current[i + 1]?.focus() : next())}
              />
            </View>
          ))}
        </View>
        <ValidationMessage message={error || 'For example 27 / 12 / 1998'} tone={error ? 'error' : 'info'} />
      </View>
      <PrimaryButton title="Next" onPress={next} disabled={!birth.day || !birth.month || birth.year.length < 4} />
    </AuthScreen>
  );
}
