import React, { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { PASSWORD_POLICY_HINT, fieldErrors, signUpSchema } from '@sinc/shared';
import { AuthScaffold } from '@/components/AuthScaffold';
import { AppText, Button, FormError, TextField } from '@/components/ui';
import { useAuth } from '@/providers/AuthProvider';
import { env } from '@/lib/env';
import { friendlyError } from '@/lib/errors';
import { useTheme } from '@/theme';

export default function SignUp() {
  const t = useTheme();
  const { signUp } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const toSignIn = () => (router.canGoBack() ? router.back() : router.replace('/sign-in'));

  async function submit() {
    setFormError(null);
    const parsed = signUpSchema.safeParse({ ...form, acceptedTerms });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setLoading(true);
    try {
      const { needsConfirmation } = await signUp(parsed.data.name, parsed.data.email, parsed.data.password);
      if (needsConfirmation) setSentTo(parsed.data.email);
    } catch (e) {
      const message = friendlyError(e);
      // Show a problem with the address next to the address.
      if (/account with this email/i.test(message)) setErrors({ email: message });
      else setFormError(message);
    } finally {
      setLoading(false);
    }
  }

  if (sentTo) {
    return (
      <AuthScaffold title="Check your inbox" subtitle={`We sent a confirmation link to ${sentTo}. Open it on this device, then sign in.`}>
        <Button title="Back to sign in" onPress={() => router.replace('/sign-in')} />
      </AuthScaffold>
    );
  }

  return (
    <AuthScaffold
      title="Join SINC"
      onBack={toSignIn}
      subtitle="Where ambition finds its people"
      footer={
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <AppText tone="secondary">Already a member?</AppText>
          <Pressable onPress={toSignIn} accessibilityRole="link" style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
            <AppText tone="brand" variant="bodyStrong">Sign in</AppText>
          </Pressable>
        </View>
      }
    >
      <FormError message={formError} />
      <TextField label="Full name" value={form.name} onChangeText={set('name')} error={errors.name} autoComplete="name" textContentType="name" placeholder="Your name" />
      <TextField label="Email" value={form.email} onChangeText={set('email')} error={errors.email} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" placeholder="you@example.com" />
      <TextField label="Password" value={form.password} onChangeText={set('password')} error={errors.password} hint={PASSWORD_POLICY_HINT} secureTextEntry secureToggle autoComplete="new-password" textContentType="newPassword" />
      <View style={{ gap: t.space[2] }}>
        <Pressable
          onPress={() => setAcceptedTerms((v) => !v)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: acceptedTerms }}
          accessibilityLabel="I'm 18 or older and agree to the SINC Terms and Privacy Policy"
          style={{ flexDirection: 'row', gap: t.space[3], alignItems: 'center', minHeight: 44 }}
        >
          <Ionicons name={acceptedTerms ? 'checkbox' : 'square-outline'} size={22} color={acceptedTerms ? t.x.accent : t.c.textMuted} />
          <AppText style={{ flex: 1 }}>I&apos;m 18 or older and agree to the SINC Terms and Privacy Policy</AppText>
        </Pressable>
        {env.webUrl ? (
          <View style={{ flexDirection: 'row', gap: t.space[4] }}>
            <AppText variant="footnote" tone="brand" accessibilityRole="link" onPress={() => Linking.openURL(`${env.webUrl}/terms`)}>Read the Terms</AppText>
            <AppText variant="footnote" tone="brand" accessibilityRole="link" onPress={() => Linking.openURL(`${env.webUrl}/privacy`)}>Read the Privacy Policy</AppText>
          </View>
        ) : null}
        <FormError message={errors.acceptedTerms ?? null} />
      </View>
      <Button title="Create account" onPress={submit} loading={loading} />
    </AuthScaffold>
  );
}
