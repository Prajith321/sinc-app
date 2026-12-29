import React, { useState } from 'react';
import { Linking, Modal, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  confirmNotice,
  fetchMemberStanding,
  noticeTexts,
  SUSPENDED_CAN,
  SUSPENDED_CANNOT,
  suspensionEnd,
  TEAM_CONTACT_EMAIL,
  type MemberStanding,
} from '@sinc/shared';
import { BrandLogo } from '@/components/BrandLogo';
import { AppText, Button, Card, FormError } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/AuthProvider';
import { contentFrame, useTheme } from '@/theme';

/** What the SINC team told this member, shown when they open the app: a suspension, a warning or a removal. */
export function MemberNotices() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { user, signOut } = useAuth();
  const qc = useQueryClient();
  const key = ['member-standing', user?.id];
  const { data } = useQuery({ queryKey: key, queryFn: () => fetchMemberStanding(supabase), enabled: !!user, staleTime: 5 * 60_000 });
  const [readSuspension, setReadSuspension] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const suspension = data?.suspension && (!data.suspension.ends_at || data.suspension.created_at !== readSuspension) ? data.suspension : null;
  const notice = suspension ? undefined : data?.notices[0];
  if (!suspension && !notice) return null;

  const confirm = async () => {
    if (!notice) return;
    setBusy(true);
    setError(null);
    try {
      await confirmNotice(supabase, notice.id);
      qc.setQueryData<MemberStanding>(key, (old) => old && { ...old, notices: old.notices.filter((n) => n.id !== notice.id) });
    } catch (e) {
      setError(friendlyError(e));
    }
    setBusy(false);
  };
  const texts = notice ? noticeTexts(notice) : null;

  return (
    // The back button does nothing here: the member confirms the notice, or logs out.
    <Modal visible animationType="none" onRequestClose={() => {}}>
      <View style={{ flex: 1, backgroundColor: t.c.bgApp, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <ScrollView contentContainerStyle={{ ...contentFrame, padding: t.space[5], gap: t.space[4] }}>
          <BrandLogo size={36} />
          <AppText variant="title1" accessibilityRole="header" style={{ marginTop: t.space[5] }}>{suspension ? 'Your account is suspended' : texts!.title}</AppText>
          {suspension ? <AppText variant="bodyStrong">{suspensionEnd(suspension)}</AppText> : null}
          {texts?.intro ? <AppText tone="secondary">{texts.intro}</AppText> : null}
          <Card style={{ gap: t.space[1] }}>
            <AppText variant="footnote" tone="muted">{suspension || notice?.kind !== 'team' ? 'Reason' : 'Message'}</AppText>
            <AppText>{suspension ? suspension.reason : notice!.message}</AppText>
          </Card>
          {suspension?.ends_at ? (
            <>
              <AppText tone="secondary">{SUSPENDED_CANNOT}</AppText>
              <AppText tone="secondary">{SUSPENDED_CAN}</AppText>
            </>
          ) : null}
          {suspension || notice?.kind !== 'team' ? (
            <AppText tone="secondary">
              {suspension ? 'If you think this is a mistake, write to ' : 'Questions? Write to '}
              <AppText tone="brand" accessibilityRole="link" onPress={() => void Linking.openURL(`mailto:${TEAM_CONTACT_EMAIL}`)}>{TEAM_CONTACT_EMAIL}</AppText>.
              {suspension && !suspension.ends_at ? ' You can also ask us there to delete your account.' : ''}
            </AppText>
          ) : null}
        </ScrollView>
        <View style={{ ...contentFrame, padding: t.space[5], gap: t.space[3] }}>
          <FormError message={error} />
          {suspension?.ends_at ? <Button title="Continue to SINC" size="lg" onPress={() => setReadSuspension(suspension.created_at)} /> : null}
          {notice ? <Button title="I understand" size="lg" loading={busy} onPress={confirm} /> : null}
          {suspension ? <Button title="Log out" size="lg" variant="secondary" onPress={() => void signOut()} /> : null}
        </View>
      </View>
    </Modal>
  );
}
