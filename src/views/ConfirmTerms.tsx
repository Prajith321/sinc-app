import React, { useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import AuthLayout, { AuthPhoto } from '../components/AuthLayout';
import AuthButton from '../components/AuthButton';
import TermsCheckbox, { TERMS_ERROR } from '../components/TermsCheckbox';

/** Shown once to members whose account was created with Google, before they can use SINC. */
export default function ConfirmTerms() {
  const { confirmTerms, logout } = useAuth();
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const termsRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accepted) {
      setError(TERMS_ERROR);
      termsRef.current?.focus();
      return;
    }
    setError('');
    setIsSaving(true);
    const res = await confirmTerms();
    if (!res.success) {
      setError(res.error || '');
      setIsSaving(false);
    }
  };

  return (
    <AuthLayout
      headline="Find people to build with"
      picture={<AuthPhoto name="meetup" size={[1280, 853]} place="wide" domain={{ icon: 'business', label: 'Business' }} message="Can I join your project?" />}
      title="One last step"
      intro="Please confirm this before you start using SINC."
    >
      <form onSubmit={handleSubmit} className="auth-form" noValidate>
        <TermsCheckbox
          ref={termsRef}
          checked={accepted}
          onChange={(checked) => {
            setAccepted(checked);
            setError('');
          }}
          error={error}
        />
        <AuthButton type="submit" isLoading={isSaving} id="confirm-terms-btn">
          Continue
        </AuthButton>
      </form>
      <button type="button" className="login-signup-btn" onClick={logout}>
        Sign out
      </button>
    </AuthLayout>
  );
}
