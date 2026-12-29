import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { AppText, Avatar, Button, FormError } from '@/components/ui';
import { BrandLogo } from '@/components/BrandLogo';
import { AuthScreen, PrimaryButton, SecondaryButton } from '@/components/auth/AuthScreen';
import { SuccessAnimation } from '@/components/auth/SuccessAnimation';
import { TermsCheckbox } from '@/components/auth/TermsCheckbox';
import { UsernameInput } from '@/components/auth/UsernameInput';
import { pickPhoto, saveAvatar, saveUsername, type PickedPhoto } from '@/features/avatar';
import { useUsername } from '@/hooks/useUsername';
import { friendlyError } from '@/lib/errors';
import { useAuth, type Onboarding as Kind } from '@/providers/AuthProvider';
import { useTheme } from '@/theme';

type Step = 'terms' | 'username' | 'photo' | 'done';

const FIRST: Record<Kind, Step> = { google: 'terms', email: 'photo' };

/** What is left after the account exists. Google members agree to the terms and choose a username here. */
export default function Onboarding() {
  const { onboarding } = useAuth();
  const [step, setStep] = useState<Step>(FIRST[onboarding ?? 'email']);
  if (step === 'terms') return <Terms onDone={() => setStep('username')} />;
  if (step === 'username') return <Username onDone={() => setStep('photo')} />;
  if (step === 'photo') return <Photo onDone={() => setStep('done')} />;
  return <Done />;
}

function useWork() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function Terms({ onDone }: { onDone: () => void }) {
  const { confirmTerms, signOut } = useAuth();
  const [accepted, setAccepted] = useState(false);
  const { busy, error, run } = useWork();
  return (
    <AuthScreen title="Agree to the terms" subtitle="Please read how SINC works and how we look after your information." footer={{ label: 'Log out', onPress: () => void signOut() }}>
      <TermsCheckbox checked={accepted} onChange={setAccepted} />
      <FormError message={error} />
      <PrimaryButton
        title="Continue"
        disabled={!accepted}
        loading={busy}
        onPress={() =>
          run(async () => {
            await confirmTerms();
            onDone();
          })
        }
      />
    </AuthScreen>
  );
}

function Username({ onDone }: { onDone: () => void }) {
  const { user, profile, refreshProfile } = useAuth();
  const [typed, setTyped] = useState<string | null>(null);
  const username = typed ?? profile?.username ?? '';
  const check = useUsername(username, profile?.username);
  const { busy, error, run } = useWork();
  const ready = check.state === 'available';
  const save = () => {
    if (!ready || !user) return;
    void run(async () => {
      if (username !== profile?.username) {
        await saveUsername(user.id, username);
        await refreshProfile();
      }
      onDone();
    });
  };
  return (
    <AuthScreen title="Create a username" subtitle="Choose a username that represents you, or keep this one. You can change it later.">
      <UsernameInput value={username} onChange={setTyped} check={check} onSubmit={save} />
      <FormError message={error} />
      {check.state === 'failed' ? <PrimaryButton title="Check again" onPress={check.retry} /> : <PrimaryButton title="Next" onPress={save} disabled={!ready} loading={busy} />}
    </AuthScreen>
  );
}

function Photo({ onDone }: { onDone: () => void }) {
  const t = useTheme();
  const { user, profile, refreshProfile } = useAuth();
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const { busy, error, run } = useWork();
  const pick = (source: 'camera' | 'library') => () =>
    run(async () => {
      const picked = await pickPhoto(source);
      if (picked) setPhoto(picked);
    });
  const save = () =>
    run(async () => {
      if (!user || !photo) return;
      await saveAvatar(user.id, photo);
      await refreshProfile();
      onDone();
    });
  return (
    <AuthScreen title="Add a profile photo" subtitle="A photo helps people recognise you. Everyone on SINC can see it." footer={photo || busy ? undefined : { label: 'Skip for now', onPress: onDone }}>
      <View style={{ alignItems: 'center', paddingVertical: t.space[4] }}>
        <Avatar uri={photo?.uri ?? profile?.avatar_url} name={profile?.name} size={148} />
      </View>
      <FormError message={error} />
      {photo ? (
        <>
          <PrimaryButton title="Save photo" onPress={save} loading={busy} />
          <SecondaryButton title="Choose another" onPress={pick('library')} disabled={busy} />
          <Button title="Remove photo" variant="ghost" onPress={() => setPhoto(null)} disabled={busy} />
        </>
      ) : (
        <>
          <PrimaryButton title="Choose from gallery" onPress={pick('library')} disabled={busy} />
          <SecondaryButton title="Take a photo" onPress={pick('camera')} disabled={busy} />
        </>
      )}
    </AuthScreen>
  );
}

function Done() {
  const t = useTheme();
  const { profile, finishOnboarding } = useAuth();
  const [leaving, setLeaving] = useState(false);
  // Leave once the tap is drawn, so the button reacts before the app opens.
  useEffect(() => {
    if (leaving) {
      finishOnboarding();
      router.replace('/');
    }
  }, [leaving, finishOnboarding]);
  const firstName = profile?.name.split(' ')[0];
  return (
    <View style={{ flex: 1, backgroundColor: t.c.bgApp, justifyContent: 'center', paddingHorizontal: t.space[5] }}>
      <View style={{ width: '100%', maxWidth: 440, alignSelf: 'center', alignItems: 'center', gap: t.space[8] }}>
        <BrandLogo size={36} />
        <SuccessAnimation />
        <View style={{ gap: t.space[2], alignItems: 'center' }}>
          <AppText variant="title1" accessibilityRole="header" style={{ textAlign: 'center' }}>
            {firstName ? `You’re in, ${firstName}` : 'You’re in'}
          </AppText>
          <AppText tone="secondary" style={{ textAlign: 'center' }}>
            {profile ? `Your account is ready. People can find you as @${profile.username}.` : 'Your account is ready.'}
          </AppText>
        </View>
        <View style={{ alignSelf: 'stretch' }}>
          <PrimaryButton title="Continue to SINC" onPress={() => setLeaving(true)} loading={leaving} />
        </View>
      </View>
    </View>
  );
}
