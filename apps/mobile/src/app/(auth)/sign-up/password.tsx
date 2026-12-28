import React, { useState } from 'react';
import { router } from 'expo-router';
import { validatePassword } from '@sinc/shared';
import { AuthScreen, PrimaryButton, backOr } from '@/components/auth/AuthScreen';
import { PasswordInput, PasswordRules } from '@/components/auth/AuthTextInput';
import { useSignUpDraft } from '@/providers/SignUpDraft';

export default function SignUpPassword() {
  const { draft, update } = useSignUpDraft();
  const [error, setError] = useState<string | null>(null);
  const next = () => {
    const problem = validatePassword(draft.password);
    setError(problem);
    if (!problem) router.push('/sign-up/terms');
  };
  return (
    <AuthScreen
      title="Create a password"
      subtitle="Create a secure password to protect your SINC account."
      step={5}
      onBack={backOr('/welcome')}
      footer={{ label: 'I already have an account', onPress: () => router.dismissTo('/sign-in') }}
    >
      <PasswordInput
        label="Password"
        value={draft.password}
        onChangeText={(password) => {
          update({ password });
          setError(null);
        }}
        error={error}
        autoFocus
        autoComplete="new-password"
        textContentType="newPassword"
        passwordRules="minlength: 8; required: lower; required: upper; required: digit;"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={next}
      />
      <PasswordRules password={draft.password} />
      <PrimaryButton title="Next" onPress={next} disabled={!draft.password} />
    </AuthScreen>
  );
}
