import React, { useRef, useState } from 'react';
import { View, type TextInputInstance } from 'react-native';
import { router } from 'expo-router';
import { fieldErrors, signInSchema } from '@sinc/shared';
import { AppText, Divider, FormError } from '@/components/ui';
import { AuthScreen, AuthenticationFooter, PrimaryButton, backOr } from '@/components/auth/AuthScreen';
import { AuthTextInput, PasswordInput } from '@/components/auth/AuthTextInput';
import { SocialAuthenticationButton } from '@/components/auth/SocialAuthenticationButton';
import { useCountdown } from '@/hooks/useCountdown';
import { useGoogleSignIn } from '@/hooks/useGoogleSignIn';
import { env } from '@/lib/env';
import { errorCode, friendlyError, isRateLimited } from '@/lib/errors';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/theme';

const LOCKOUT_SECONDS = 60;

export default function SignIn() {
  const t = useTheme();
  const { signIn, setPending } = useAuth();
  const google = useGoogleSignIn();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [locked, lock] = useCountdown();
  const passwordField = useRef<TextInputInstance>(null);

  async function submit() {
    if (loading || locked) return;
    setFormError(null);
    const parsed = signInSchema.safeParse({ email, password });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setLoading(true);
    try {
      await signIn(parsed.data.email, parsed.data.password);
      // Navigation happens by itself: the root layout shows the app once there is a session.
    } catch (e) {
      if (errorCode(e) === 'email_not_confirmed') {
        setPending({ email: parsed.data.email.toLowerCase(), password: parsed.data.password });
        router.push('/verify');
      } else {
        if (isRateLimited(e)) lock(LOCKOUT_SECONDS);
        setFormError(friendlyError(e));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthScreen title="Log in to SINC" onBack={backOr('/welcome')} footer={{ label: 'Create new account', onPress: () => router.push(env.googleSignIn ? '/sign-up' : '/sign-up/email') }}>
      <FormError message={formError ?? google.error} />
      <AuthTextInput
        label="Email"
        value={email}
        onChangeText={(v) => {
          setEmail(v);
          setErrors(({ email: _cleared, ...rest }) => rest);
        }}
        error={errors.email}
        clearable
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        textContentType="username"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordField.current?.focus()}
      />
      <PasswordInput
        ref={passwordField}
        label="Password"
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          setErrors(({ password: _cleared, ...rest }) => rest);
        }}
        error={errors.password}
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <PrimaryButton title={locked ? `Try again in ${locked}s` : 'Log in'} onPress={submit} loading={loading} disabled={locked > 0 || google.busy} />
      <AuthenticationFooter
        label="Forgot password?"
        onPress={() => {
          // They come back with a new password, so the old one and its error must be gone.
          setPassword('');
          setFormError(null);
          router.push('/forgot-password');
        }}
      />
      {env.googleSignIn ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
            <View style={{ flex: 1 }}><Divider /></View>
            <AppText variant="footnote" tone="secondary">or</AppText>
            <View style={{ flex: 1 }}><Divider /></View>
          </View>
          <SocialAuthenticationButton icon="logo-google" title="Continue with Google" onPress={google.start} loading={google.busy} disabled={loading} />
        </>
      ) : null}
    </AuthScreen>
  );
}
