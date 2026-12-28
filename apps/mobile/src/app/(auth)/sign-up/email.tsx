import React, { useState } from 'react';
import { router } from 'expo-router';
import { fieldErrors, forgotPasswordSchema } from '@sinc/shared';
import { AuthScreen, PrimaryButton, backOr } from '@/components/auth/AuthScreen';
import { AuthTextInput } from '@/components/auth/AuthTextInput';
import { useSignUpDraft } from '@/providers/SignUpDraft';

export default function SignUpEmail() {
  const { draft, update } = useSignUpDraft();
  const [error, setError] = useState<string | undefined>();
  const next = () => {
    const parsed = forgotPasswordSchema.safeParse({ email: draft.email });
    if (!parsed.success) return setError(fieldErrors(parsed.error).email);
    update({ email: parsed.data.email });
    router.push('/sign-up/name');
  };
  return (
    <AuthScreen
      title="What’s your email?"
      subtitle="We’ll send a message to confirm it’s you. Other members never see it."
      step={1}
      onBack={backOr('/welcome')}
      footer={{ label: 'I already have an account', onPress: () => router.dismissTo('/sign-in') }}
    >
      <AuthTextInput
        label="Email"
        value={draft.email}
        onChangeText={(email) => {
          update({ email });
          setError(undefined);
        }}
        error={error}
        clearable
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={next}
      />
      <PrimaryButton title="Next" onPress={next} disabled={!draft.email.trim()} />
    </AuthScreen>
  );
}
