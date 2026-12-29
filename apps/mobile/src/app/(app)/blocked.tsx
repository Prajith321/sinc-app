import React from 'react';
import { Alert, FlatList, RefreshControl, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppText, Avatar, Button, EmptyState, ErrorState, FormError, RowSkeleton } from '@/components/ui';
import { goBack } from '@/components/HeaderCancel';
import { useToast } from '@/providers/ToastProvider';
import { fetchBlockedAccounts, unblockMember } from '@/features/api';
import { useAuth } from '@/providers/AuthProvider';
import { friendlyError } from '@/lib/errors';
import { relativeTime } from '@sinc/shared';
import { contentFrame, useTheme } from '@/theme';
import { VerifiedBadge } from '@/components/VerifiedBadge';

/** Members you have blocked, with Unblock. */
export default function BlockedAccounts() {
  const t = useTheme();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['blocked-accounts', user?.id];
  const list = useQuery({ queryKey: key, queryFn: fetchBlockedAccounts, enabled: !!user });
  const unblock = useMutation({
    mutationFn: (id: string) => unblockMember(user!.id, id),
    // The member leaves the list at once, and comes back with a message if that could not be saved.
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: key });
      const before = list.data;
      qc.setQueryData<typeof before>(key, (old) => old?.filter((x) => x.id !== id));
      return before;
    },
    onError: (_error, _id, before) => qc.setQueryData(key, before),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
    onSuccess: () => {
      toast('Member unblocked');
      qc.invalidateQueries({ queryKey: ['posts'] });
      qc.invalidateQueries({ queryKey: ['feed'] });
    },
  });
  const confirm = (id: string, name: string) =>
    Alert.alert(`Unblock ${name}?`, 'They will be able to see your posts and profile and message you again. They are not told that you unblocked them.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unblock', onPress: () => unblock.mutate(id) },
    ]);

  return (
    <FlatList
      data={list.data ?? []}
      keyExtractor={(x) => x.id}
      refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} tintColor={t.c.brandBright} />}
      contentContainerStyle={{ ...contentFrame, padding: t.space[4], gap: t.space[2], paddingBottom: t.space[10] }}
      ListHeaderComponent={
        <View style={{ gap: t.space[3], marginBottom: t.space[2] }}>
          <AppText variant="footnote" tone="muted">
            Blocked members cannot see your profile or posts, follow you or message you, and you will not see theirs. They are not notified.
          </AppText>
          <FormError message={unblock.isError ? friendlyError(unblock.error) : null} />
        </View>
      }
      renderItem={({ item }) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[3], borderRadius: t.radius.lg, backgroundColor: t.c.bgCard, borderWidth: 1, borderColor: t.x.hairline }}>
          <Avatar uri={item.avatar_url} name={item.name} size={44} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {item.name}<VerifiedBadge userId={item.id} />
            </AppText>
            <AppText variant="footnote" tone="muted" numberOfLines={1}>
              @{item.username}
            </AppText>
            <AppText variant="caption" tone="muted">
              Blocked {relativeTime(item.blocked_at)} ago
            </AppText>
          </View>
          <Button
            title="Unblock"
            size="sm"
            variant="secondary"
            onPress={() => confirm(item.id, item.name)}
            accessibilityLabel={`Unblock ${item.name}`}
          />
        </View>
      )}
      ListEmptyComponent={
        list.isPending ? (
          <RowSkeleton count={4} />
        ) : list.isError ? (
          <ErrorState message={friendlyError(list.error)} onRetry={() => list.refetch()} />
        ) : (
          <EmptyState icon="ban-outline" title="No blocked accounts" body="You can block someone from the menu on their profile or on any of their posts." action={<Button title="Back to settings" variant="secondary" icon="arrow-back" onPress={goBack} />} />
        )
      }
    />
  );
}
