import React from 'react';
import { useQuery } from '@tanstack/react-query';
import ProfileSetupWizard, { type ProfileSetupWizardProps } from './ProfileSetupWizard';
import { getSavedProfileForm } from '../../lib/profileService';

const STEPS = [1, 2, 3, 4, 5, 6, 7, 8];

/** Profile setup for a new member. Starts from what is already saved, so a reload never blanks an answer. */
export default function NewMemberSetup({ profileUser, onSave, onCancel }: ProfileSetupWizardProps) {
  const saved = useQuery({
    queryKey: ['profile-setup', profileUser.id],
    queryFn: () => getSavedProfileForm(profileUser.id),
    // The form keeps its own copy once it is open
    staleTime: Infinity,
    gcTime: 0
  });

  if (saved.isPending) return <p role="status" style={{ textAlign: 'center' }}>Opening profile setup…</p>;
  if (saved.isError) {
    return (
      <div role="alert" style={{ textAlign: 'center' }}>
        <p>We could not load your profile. Check your connection and try again.</p>
        <button type="button" className="sinc-btn sinc-btn-primary" onClick={() => saved.refetch()}>Try again</button>
      </div>
    );
  }

  const done: number[] = saved.data.profile_setup_completed_steps || [];
  return (
    <ProfileSetupWizard
      profileUser={{ ...profileUser, ...saved.data }}
      initialStep={STEPS.find((step) => !done.includes(step)) ?? 9}
      cancelLabel="Set up later"
      onSave={onSave}
      onCancel={onCancel}
    />
  );
}
