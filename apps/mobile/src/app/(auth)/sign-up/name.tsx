import React, { useState } from 'react';
import { router } from 'expo-router';
import { displayNameSchema } from '@sinc/shared';
import { AuthScreen, PrimaryButton, backOr } from '@/components/auth/AuthScreen';
import { AuthTextInput } from '@/components/auth/AuthTextInput';
import { useSignUpDraft } from '@/providers/SignUpDraft';

export default function SignUpName() {
  const { draft, update } = useSignUpDraft();
  const [error, setError] = useState<string | undefined>();
  const next = () => {
    const parsed = displayNameSchema.safeParse(draft.name.replace(/\s+/g, ' '));
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    update({ name: parsed.data });
    router.push('/sign-up/birthday');
  };
  return (
    <AuthScreen
      title="What’s your name?"
      subtitle="Use the name people know you by, so they can find you."
      step={2}
      onBack={backOr('/welcome')}
      footer={{ label: 'I already have an account', onPress: () => router.dismissTo('/sign-in') }}
    >
      <AuthTextInput
        label="Full name"
        value={draft.name}
        onChangeText={(name) => {
          update({ name });
          setError(undefined);
        }}
        error={error}
        clearable
        autoFocus
        autoCapitalize="words"
        autoCorrect={false}
        autoComplete="name"
        textContentType="name"
        maxLength={80}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={next}
      />
      <PrimaryButton title="Next" onPress={next} disabled={!draft.name.trim()} />
    </AuthScreen>
  );
}
