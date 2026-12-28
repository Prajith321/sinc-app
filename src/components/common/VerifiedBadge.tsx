'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { VERIFIED_LABEL, VERIFIED_STALE_MS, verifiedLoader } from '@sinc/shared';
import { supabase } from '@/lib/supabase';

const isVerified = verifiedLoader(supabase);

/**
 * The verified badge next to a member's name, or nothing. It asks the database who has it, so a removed badge
 * disappears everywhere; no page hands in its own answer.
 */
export default function VerifiedBadge({ userId, size = 16 }: { userId?: string | null; size?: number }) {
  const { data } = useQuery({ queryKey: ['verified', userId], queryFn: () => isVerified(userId!), enabled: Boolean(userId), staleTime: VERIFIED_STALE_MS });
  if (!data) return null;
  return (
    <svg className="verified-badge" width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={VERIFIED_LABEL}>
      <title>{VERIFIED_LABEL}</title>
      <path fill="var(--sinc-brand)" d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z" />
      <path fill="none" stroke="var(--sinc-text-on-brand)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" d="m8.4 12.2 2.4 2.4 4.8-4.9" />
    </svg>
  );
}
