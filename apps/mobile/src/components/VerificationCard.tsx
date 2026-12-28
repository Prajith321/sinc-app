import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  answerVerification, fetchMyVerification, profileCompletion, requestVerification, setVerificationPreference, verificationTexts,
  VERIFICATION_ANSWER_MAX, VERIFICATION_AUTOMATIC, VERIFICATION_AUTOMATIC_HINT, VERIFICATION_CONSENT, VERIFICATION_REVIEWED,
  type CompletionFields, type MyVerification,
} from '@sinc/shared';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/providers/ToastProvider';
import { fonts, useTheme } from '@/theme';
import { AppText, Button, Card, ErrorState, PressableScale, Skeleton, TextField } from './ui';

function Check({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => onChange(!checked)}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={({ pressed }) => ({ flexDirection: 'row', gap: t.space[3], alignItems: 'center', minHeight: t.touch.comfortable, opacity: pressed || disabled ? 0.7 : 1 })}
    >
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={26} color={checked ? t.x.accent : t.c.textSecondary} />
      <View style={{ flex: 1 }}>
        <AppText>{label}</AppText>
        {hint ? <AppText variant="footnote" tone="muted">{hint}</AppText> : null}
      </View>
    </Pressable>
  );
}

/** On a member's own profile: how complete it is, and where they stand with the verified badge. */
export function VerificationCard({ userId, profile }: { userId: string; profile: CompletionFields }) {
  const t = useTheme();
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['my-verification', userId];
  const { data: v, isPending, isError, error, refetch } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const mine = await fetchMyVerification(supabase);
      qc.setQueryData(['verified', userId], mine.verified);
      return mine;
    },
    staleTime: 0,
  });
  const [consent, setConsent] = useState(false);
  const [answer, setAnswer] = useState('');
  const send = useMutation({
    mutationFn: ({ work }: { work: () => Promise<MyVerification>; done?: string }) => work(),
    retry: false,
    onSuccess: (mine, { done }) => {
      qc.setQueryData(key, mine);
      if (done) toast(done);
    },
    onError: () => void refetch(),
  });

  if (isPending) return <Skeleton height={132} radius={t.radius.xl} />;
  if (isError) return <ErrorState message={friendlyError(error)} onRetry={() => void refetch()} />;

  const texts = verificationTexts(v);
  // What is required comes from the server; the optional parts are only suggestions.
  const todo = profileCompletion(profile).steps.filter((s) => (s.required ? !v.steps[s.key] : !s.done && !v.verified));
  // With a complete profile the button does the same at once, so there it is only for switching it off.
  const offerAutomatic = v.mode !== 'manual' && (v.status === 'not_eligible' || (v.status === 'eligible' && v.automatic));
  return (
    <Card style={{ gap: t.space[3] }}>
      <View style={{ flexDirection: 'row', gap: t.space[3] }}>
        <MaterialIcons name="verified" size={22} color={t.x.accent} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" accessibilityRole="header">{texts.title}</AppText>
          <AppText variant="footnote" tone="secondary">{texts.body}</AppText>
        </View>
      </View>

      <View style={{ gap: t.space[2] }}>
        <AppText variant="footnote" style={{ fontVariant: ['tabular-nums'], fontFamily: fonts.semibold }}>Profile completion: {v.completion}%</AppText>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: t.c.bgSurfaceSecondary, overflow: 'hidden' }}>
          <View style={{ width: `${v.completion}%`, height: '100%', borderRadius: 3, backgroundColor: t.c.brand }} />
        </View>
      </View>

      {todo.length ? (
        <View>
          {todo.map((s) => (
            <PressableScale
              key={s.key}
              onPress={() => router.push({ pathname: '/edit-profile', params: { section: s.key } })}
              accessibilityRole="button"
              accessibilityLabel={`${s.label}, ${s.required ? 'required' : 'optional'}. Add it now.`}
              bg="transparent"
              pressedBg={t.c.bgCardHover}
              scaleTo={0.99}
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], minHeight: 44, paddingHorizontal: t.space[1], borderRadius: t.radius.md }}
            >
              <Ionicons name="ellipse-outline" size={16} color={t.c.textMuted} />
              <AppText variant="callout" style={{ flex: 1 }}>{s.label}</AppText>
              <AppText variant="caption" style={{ fontFamily: fonts.semibold, color: s.required ? t.x.accent : t.c.textMuted }}>{s.required ? 'Required' : 'Optional'}</AppText>
              <Ionicons name="chevron-forward" size={16} color={t.c.textMuted} />
            </PressableScale>
          ))}
        </View>
      ) : null}

      {v.message ? (
        <View style={{ gap: 2, padding: t.space[3], borderRadius: t.radius.md, backgroundColor: t.c.bgSurfaceSecondary }}>
          <AppText variant="footnote" tone="secondary" style={{ fontFamily: fonts.semibold }}>From the SINC team</AppText>
          <AppText>{v.message}</AppText>
        </View>
      ) : null}

      {v.status === 'needs_info' ? (
        <>
          <TextField label="Your answer" value={answer} onChangeText={setAnswer} multiline maxLength={VERIFICATION_ANSWER_MAX} style={{ minHeight: 96, textAlignVertical: 'top' }} hint="Only the SINC team reads this. Do not send passwords or identity documents." />
          <Button title="Send answer" loading={send.isPending} disabled={answer.trim().length < 5} onPress={() => send.mutate({ work: () => answerVerification(supabase, answer), done: 'Your answer was sent' })} />
        </>
      ) : null}

      {v.can_ask || offerAutomatic ? <AppText variant="footnote" tone="secondary">{VERIFICATION_REVIEWED}</AppText> : null}
      {v.can_ask ? (
        <>
          <Check checked={consent} onChange={setConsent} label={VERIFICATION_CONSENT} />
          <Button title="Request verification" loading={send.isPending} disabled={!consent} onPress={() => send.mutate({ work: () => requestVerification(supabase, consent), done: 'Your request was sent' })} />
        </>
      ) : null}
      {offerAutomatic ? (
        <Check checked={v.automatic} disabled={send.isPending} label={VERIFICATION_AUTOMATIC} hint={VERIFICATION_AUTOMATIC_HINT} onChange={(on) => send.mutate({ work: () => setVerificationPreference(supabase, on) })} />
      ) : null}
      {send.isError ? <AppText variant="footnote" tone="danger" accessibilityLiveRegion="polite">{friendlyError(send.error)}</AppText> : null}
    </Card>
  );
}
