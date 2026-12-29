import React from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoadingState } from '@/components/ui';
import { ActionList, Sheet, type useSheet } from '@/components/chat/Sheet';
import { pickPhoto, removeAvatar, saveAvatar } from '@/features/avatar';
import { friendlyError } from '@/lib/errors';
import { useAuth } from '@/providers/AuthProvider';
import { useToast } from '@/providers/ToastProvider';

/** Changes the profile photo. It is saved right away, separately from the rest of the profile form. */
export function PhotoSheet({ sheet, hasPhoto }: { sheet: ReturnType<typeof useSheet<true>>; hasPhoto: boolean }) {
  const { user, refreshProfile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const change = useMutation({
    mutationFn: async (action: 'camera' | 'library' | 'remove') => {
      if (action === 'remove') await removeAvatar(user!.id);
      else {
        const photo = await pickPhoto(action);
        if (!photo) return null;
        await saveAvatar(user!.id, photo);
      }
      await Promise.all([refreshProfile(), qc.invalidateQueries({ queryKey: ['profile', user!.id] })]);
      return action === 'remove' ? 'Photo removed' : 'Photo saved';
    },
    onSuccess: (message) => {
      sheet.close();
      if (message) toast(message);
    },
    onError: (e) => {
      sheet.close();
      toast(friendlyError(e), 'error');
    },
  });
  const run = (action: 'camera' | 'library' | 'remove') => () => change.mutate(action);
  return (
    <Sheet {...sheet.props} title="Profile photo">
      {change.isPending ? (
        <View style={{ height: 156 }}>
          <LoadingState label="Saving" />
        </View>
      ) : (
        <ActionList
          actions={[
            { label: 'Choose from gallery', icon: 'image-outline', onPress: run('library') },
            { label: 'Take a photo', icon: 'camera-outline', onPress: run('camera') },
            ...(hasPhoto ? [{ label: 'Remove photo', icon: 'trash-outline' as const, danger: true, onPress: run('remove') }] : []),
          ]}
        />
      )}
    </Sheet>
  );
}
