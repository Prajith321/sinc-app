import React, { useEffect } from 'react';
import { router } from 'expo-router';
import { AuthScreen, PrimaryButton, backOr } from '@/components/auth/AuthScreen';
import { UsernameInput } from '@/components/auth/UsernameInput';
import { suggestUsername, useUsername } from '@/hooks/useUsername';
import { useSignUpDraft } from '@/providers/SignUpDraft';

export default function SignUpUsername() {
  const { draft, update } = useSignUpDraft();
  const check = useUsername(draft.username);

  // Fill one in from the name, and again if the name changed, until the member types their own.
  const { name, usernameMadeFrom } = draft;
  const suggesting = Boolean(name) && usernameMadeFrom !== null && usernameMadeFrom !== name;
  useEffect(() => {
    if (!suggesting) return;
    let current = true;
    suggestUsername(name).then(
      (username) => current && update({ username, usernameMadeFrom: name }),
      // Offline: the member types one, and the check says what is wrong.
      () => current && update({ usernameMadeFrom: name }),
    );
    return () => {
      current = false;
    };
  }, [suggesting, name, update]);

  const ready = check.state === 'available';
  const next = () => {
    if (ready) router.push('/sign-up/password');
  };
  return (
    <AuthScreen
      title="Create a username"
      subtitle="Choose a username that represents you, or use the one we made from your name. You can change it later."
      step={4}
      onBack={backOr('/welcome')}
      footer={{ label: 'I already have an account', onPress: () => router.dismissTo('/sign-in') }}
    >
      <UsernameInput value={draft.username} onChange={(username) => update({ username, usernameMadeFrom: null })} check={check} onSubmit={next} />
      {check.state === 'failed' ? <PrimaryButton title="Check again" onPress={check.retry} /> : <PrimaryButton title="Next" onPress={next} disabled={!ready} loading={suggesting} />}
    </AuthScreen>
  );
}
