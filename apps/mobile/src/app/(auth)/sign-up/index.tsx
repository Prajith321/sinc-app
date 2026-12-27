import React from 'react';
import { Redirect, router } from 'expo-router';
import { FormError } from '@/components/ui';
import { AuthScreen, backOr } from '@/components/auth/AuthScreen';
import { SocialAuthenticationButton } from '@/components/auth/SocialAuthenticationButton';
import { useGoogleSignIn } from '@/hooks/useGoogleSignIn';
import { env } from '@/lib/env';

/** Only shown when there is a choice to make. */
export default function ChooseMethod() {
  const google = useGoogleSignIn();
  if (!env.googleSignIn) return <Redirect href="/sign-up/email" />;
  return (
    <AuthScreen
      title="Create your account"
      subtitle="Choose how you want to sign up."
      onBack={backOr('/welcome')}
      footer={{ label: 'I already have an account', onPress: () => router.dismissTo('/sign-in') }}
    >
      <FormError message={google.error} />
      <SocialAuthenticationButton icon="logo-google" title="Continue with Google" onPress={google.start} loading={google.busy} />
      <SocialAuthenticationButton icon="mail-outline" title="Continue with email" onPress={() => router.push('/sign-up/email')} disabled={google.busy} />
    </AuthScreen>
  );
}
