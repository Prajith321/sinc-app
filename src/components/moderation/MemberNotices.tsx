'use client';

import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  confirmNotice, fetchMemberStanding, noticeTexts, SUSPENDED_CAN, SUSPENDED_CANNOT, suspensionEnd, TEAM_CONTACT_EMAIL,
  type MemberStanding, type MemberSuspension,
} from '@sinc/shared';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import BrandLogo from '../brand/BrandLogo';
import Dialog from './Dialog';

const READ_KEY = 'sinc_suspension_read';

/** Shows what the SINC team told this member: a suspension as a full page, warnings and removals as a dialog. */
export default function MemberNotices({ children }: { children: React.ReactNode }) {
  const { user, isAuthenticated, isResettingPassword } = useAuth();
  const queryClient = useQueryClient();
  const ready = isAuthenticated && Boolean(user?.id) && !isResettingPassword && !user?.terms_required;
  const key = ['member-standing', user?.id];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => fetchMemberStanding(supabase),
    enabled: ready,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: true,
  });
  const [, setContinued] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const suspension = ready ? data?.suspension : null;
  // The page comes back when SINC is opened in a new tab. There is no way past a permanent suspension.
  if (suspension && (!suspension.ends_at || sessionStorage.getItem(READ_KEY) !== suspension.created_at)) {
    const onContinue = () => {
      sessionStorage.setItem(READ_KEY, suspension.created_at);
      setContinued(true);
    };
    return <SuspendedPage suspension={suspension} onContinue={onContinue} />;
  }

  const notice = ready ? data?.notices[0] : undefined;
  const confirm = async () => {
    if (!notice) return;
    setSaving(true);
    setError('');
    try {
      await confirmNotice(supabase, notice.id);
      queryClient.setQueryData<MemberStanding>(key, (old) => old && { ...old, notices: old.notices.filter((n) => n.id !== notice.id) });
    } catch (e) {
      console.warn('[MemberNotices] confirm failed:', e);
      setError('We could not save this. Check your connection and try again.');
    }
    setSaving(false);
  };
  const texts = notice && noticeTexts(notice);

  return (
    <>
      {children}
      {notice && texts && (
        <Dialog
          key={notice.id}
          open
          title={texts.title}
          description={texts.intro}
          footer={<button type="button" data-autofocus className="sinc-btn sinc-btn-primary" disabled={saving} onClick={confirm}>I understand</button>}
        >
          <p className="sinc-notice-message">{notice.message}</p>
          {notice.kind !== 'team' && <p className="sinc-dialog-text">Questions? Write to <a href={`mailto:${TEAM_CONTACT_EMAIL}`}>{TEAM_CONTACT_EMAIL}</a>.</p>}
          {error && <p className="sinc-form-error" role="alert">{error}</p>}
        </Dialog>
      )}
    </>
  );
}

function SuspendedPage({ suspension, onContinue }: { suspension: MemberSuspension; onContinue: () => void }) {
  const { logout } = useAuth();
  return (
    <main id="sinc-main-content" className="sinc-suspended">
      <div>
        <BrandLogo size={36} variant="lockup" />
        <h1>Your account is suspended</h1>
        <p className="sinc-suspended-end">{suspensionEnd(suspension)}</p>
        <h2>Reason</h2>
        <p className="sinc-notice-message">{suspension.reason}</p>
        {suspension.ends_at && (
          <>
            <h2>Until then</h2>
            <p>{SUSPENDED_CANNOT}</p>
            <p>{SUSPENDED_CAN}</p>
          </>
        )}
        <p>If you think this is a mistake, write to <a href={`mailto:${TEAM_CONTACT_EMAIL}`}>{TEAM_CONTACT_EMAIL}</a>{suspension.ends_at ? '.' : '. You can also ask us there to delete your account.'}</p>
        <div className="sinc-suspended-actions">
          {suspension.ends_at && <button type="button" className="sinc-btn sinc-btn-primary" onClick={onContinue}>Continue to SINC</button>}
          <button type="button" className="sinc-btn sinc-btn-secondary" onClick={() => void logout()}>Log out</button>
        </div>
      </div>
    </main>
  );
}
