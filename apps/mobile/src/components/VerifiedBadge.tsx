import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { VERIFIED_LABEL, VERIFIED_STALE_MS, verifiedLoader } from '@sinc/shared';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/theme';

const isVerified = verifiedLoader(supabase);

/**
 * The verified badge behind a member's name, inside the same text, or nothing. It asks the database who has it, so a
 * removed badge disappears everywhere; no screen hands in its own answer.
 */
export function VerifiedBadge({ userId, size = 16, color }: { userId?: string | null; size?: number; color?: string }) {
  const t = useTheme();
  const { data } = useQuery({ queryKey: ['verified', userId], queryFn: () => isVerified(userId!), enabled: !!userId, staleTime: VERIFIED_STALE_MS });
  if (!data) return null;
  return <> <MaterialIcons name="verified" size={size} color={color ?? t.x.accent} accessibilityLabel={VERIFIED_LABEL} /></>;
}
