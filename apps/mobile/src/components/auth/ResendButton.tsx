import React, { useState } from 'react';
import { Button } from '@/components/ui';
import { friendlyError, isRateLimited } from '@/lib/errors';
import { useToast } from '@/providers/ToastProvider';

/** Supabase accepts one email a minute for each address. */
export const RESEND_SECONDS = 60;

export function ResendButton({ what, onResend, left, restart }: { what: string; onResend: () => Promise<void>; left: number; restart: (seconds: number) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await onResend();
      restart(RESEND_SECONDS);
      toast('Sent. Check your inbox');
    } catch (e) {
      if (isRateLimited(e)) restart(RESEND_SECONDS);
      toast(friendlyError(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return <Button title={left ? `Send a new ${what} in ${left}s` : `Send a new ${what}`} variant="ghost" onPress={send} loading={busy} disabled={left > 0} />;
}
