'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Plus } from 'lucide-react';
import {
  answerVerification, fetchMyVerification, profileCompletion, requestVerification, setVerificationPreference, verificationTexts,
  VERIFICATION_ANSWER_MAX, VERIFICATION_AUTOMATIC, VERIFICATION_AUTOMATIC_HINT, VERIFICATION_CONSENT, VERIFICATION_REVIEWED,
  type CompletionSection, type MyVerification,
} from '@sinc/shared';
import { useToast } from '@/context/ToastContext';
import { supabase } from '@/lib/supabase';

/** Where the setup form asks for each required part. The headline is made from the profession. */
const WIZARD_STEP: Partial<Record<CompletionSection, number>> = { basics: 3, profession: 3, location: 2, skills: 4, domains: 8 };
const LABELS = profileCompletion({}).steps.filter((s) => s.required);

/** On a member's own profile: how complete it is, and where they stand with the verified badge. */
export default function VerificationCard({ userId, onOpenStep }: { userId: string; onOpenStep?: (step: number) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['my-verification', userId];
  const { data: v, isPending, isError, refetch } = useQuery({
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
      if (done) toast.success(done);
    },
    onError: (error) => {
      toast.error(error.message || 'That could not be saved. Please try again.');
      void refetch();
    },
  });

  if (isPending) return <div className="profile-completion-card verification-card is-loading" role="status" aria-label="Loading your verification" />;
  if (isError) {
    return (
      <div className="profile-completion-card verification-card" role="alert">
        <p className="completion-caption">Your profile completion could not be loaded.</p>
        <button type="button" className="sinc-btn sinc-btn-secondary" onClick={() => void refetch()}>Try again</button>
      </div>
    );
  }

  const texts = verificationTexts(v);
  const missing = LABELS.filter((s) => !v.steps[s.key]);
  // With a complete profile the button does the same at once, so there it is only for switching it off.
  const offerAutomatic = v.mode !== 'manual' && (v.status === 'not_eligible' || (v.status === 'eligible' && v.automatic));
  return (
    <section className="profile-completion-card verification-card" aria-labelledby="verification-title" data-status={v.status}>
      <div className="profile-completion-header">
        <div className="completion-title-wrap">
          <span className="completion-icon" aria-hidden="true"><BadgeCheck size={18} /></span>
          <div>
            <h3 className="completion-title" id="verification-title">{texts.title}</h3>
            <p className="completion-caption">{texts.body}</p>
          </div>
        </div>
      </div>

      <div className="verification-progress">
        <span>Profile completion: <strong>{v.completion}%</strong></span>
        <div className="completion-progress-track" role="progressbar" aria-label="Profile completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v.completion}>
          <div className="completion-progress-fill" style={{ width: `${v.completion}%` }} />
        </div>
      </div>

      {missing.length > 0 && (
        <div className="completion-incomplete-wrap">
          <span className="completion-subtext">Required, still to add</span>
          <div className="incomplete-sections-list">
            {missing.map((s) => onOpenStep ? (
              <button key={s.key} type="button" onClick={() => onOpenStep(WIZARD_STEP[s.key]!)} className="incomplete-sec-pill">
                <Plus size={14} className="sec-alert-icon" aria-hidden="true" /><span>{s.label}</span>
              </button>
            ) : <span key={s.key} className="incomplete-sec-pill is-text">{s.label}</span>)}
          </div>
        </div>
      )}

      {v.message && (
        <figure className="verification-message">
          <figcaption>From the SINC team</figcaption>
          <blockquote>{v.message}</blockquote>
        </figure>
      )}

      {v.status === 'needs_info' && (
        <form onSubmit={(e) => { e.preventDefault(); send.mutate({ work: () => answerVerification(supabase, answer), done: 'Your answer was sent.' }); }}>
          <label className="sinc-field">
            <span className="sinc-field-label">Your answer</span>
            <textarea className="sinc-textarea" rows={4} minLength={5} maxLength={VERIFICATION_ANSWER_MAX} required value={answer} onChange={(e) => setAnswer(e.target.value)} />
            <span className="sinc-field-hint">{answer.length}/{VERIFICATION_ANSWER_MAX}</span>
          </label>
          <p className="completion-caption">Only the SINC team reads this. Do not send passwords or identity documents.</p>
          <button type="submit" className="sinc-btn sinc-btn-primary" disabled={send.isPending || answer.trim().length < 5}>Send answer</button>
        </form>
      )}

      {(v.can_ask || offerAutomatic) && <p className="completion-caption">{VERIFICATION_REVIEWED}</p>}
      {v.can_ask && (
        <form onSubmit={(e) => { e.preventDefault(); send.mutate({ work: () => requestVerification(supabase, consent), done: 'Your request was sent.' }); }}>
          <label className="verification-check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>{VERIFICATION_CONSENT}</span>
          </label>
          <button type="submit" className="sinc-btn sinc-btn-primary" disabled={!consent || send.isPending}>{send.isPending ? 'Sending' : 'Request verification'}</button>
        </form>
      )}
      {offerAutomatic && (
        <label className="verification-check">
          <input type="checkbox" checked={v.automatic} disabled={send.isPending} onChange={(e) => { const on = e.target.checked; send.mutate({ work: () => setVerificationPreference(supabase, on) }); }} />
          <span>{VERIFICATION_AUTOMATIC}<small>{VERIFICATION_AUTOMATIC_HINT}</small></span>
        </label>
      )}
    </section>
  );
}
