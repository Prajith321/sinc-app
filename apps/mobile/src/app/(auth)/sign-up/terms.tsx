import React, { useState } from 'react';
import { router } from 'expo-router';
import { birthDateProblem, signUpSchema, toBirthDate, usernameProblem } from '@sinc/shared';
import { FormError } from '@/components/ui';
import { AuthScreen, PrimaryButton, backOr } from '@/components/auth/AuthScreen';
import { TermsCheckbox } from '@/components/auth/TermsCheckbox';
import { isUsernameAvailable } from '@/hooks/useUsername';
import { queryClient } from '@/providers/QueryProvider';
import { useToast } from '@/providers/ToastProvider';
import { friendlyError } from '@/lib/errors';
import { useAuth } from '@/providers/AuthProvider';
import { useSignUpDraft } from '@/providers/SignUpDraft';

export default function SignUpTerms() {
  const { signUp } = useAuth();
  const { draft } = useSignUpDraft();
  const toast = useToast();
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function create() {
    if (loading) return;
    setError(null);
    const parsed = signUpSchema.safeParse({ name: draft.name, email: draft.email, password: draft.password, acceptedTerms: accepted });
    const dateOfBirth = toBirthDate(draft.birth);
    if (!parsed.success || !dateOfBirth || birthDateProblem(draft.birth) || usernameProblem(draft.username)) {
      return setError('Something is missing. Go back and check your answers.');
    }
    setLoading(true);
    try {
      const { needsConfirmation } = await signUp({ ...parsed.data, username: draft.username, dateOfBirth });
      if (needsConfirmation) {
        // The account exists now: Back must not lead into the form again.
        router.dismissAll();
        router.push('/verify');
      }
    } catch (e) {
      // The database refuses a username that was taken a moment ago, without saying so. Ask it again.
      const stillFree = await isUsernameAvailable(draft.username).catch(() => true);
      if (!stillFree) {
        toast(`Someone just took ${draft.username}. Choose another username`, 'error');
        // The username screen is still open underneath: have it check again and offer free ones.
        void queryClient.invalidateQueries({ queryKey: ['username-available'] });
        router.dismissTo('/sign-up/username');
      } else setError(friendlyError(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthScreen
      title="Agree to the terms"
      subtitle="Please read how SINC works and how we look after your information."
      step={6}
      onBack={loading ? undefined : backOr('/welcome')}
      footer={loading ? undefined : { label: 'I already have an account', onPress: () => router.dismissTo('/sign-in') }}
    >
      <TermsCheckbox checked={accepted} onChange={setAccepted} />
      <FormError message={error} />
      <PrimaryButton title="Create account" onPress={create} disabled={!accepted} loading={loading} />
    </AuthScreen>
  );
}
