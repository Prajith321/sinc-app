import React, { useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import AuthButton from '../components/AuthButton';
import TermsCheckbox, { TERMS_ERROR } from '../components/TermsCheckbox';
import BrandLogo from '../components/brand/BrandLogo';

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
    <div className="auth-container">
      <div className="auth-card">
        <div className="sinc-welcome-hero">
          <BrandLogo size={64} alt="SINC" priority={true} />
          <h1 className="sinc-welcome-title">One last step</h1>
          <p className="sinc-welcome-tagline">Please confirm this before you start using SINC.</p>
        </div>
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
        <div className="auth-footer-text">
          Not you, or don&rsquo;t agree?{' '}
          <button type="button" className="auth-link-bold" onClick={logout}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
