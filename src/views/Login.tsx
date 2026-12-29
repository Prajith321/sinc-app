import React, { useEffect, useState } from 'react';
import { BRAND } from '@sinc/shared';
import { useAuth } from '../context/AuthContext';
import AuthLayout, { AuthPhoto } from '../components/AuthLayout';
import AuthInput from '../components/AuthInput';
import PasswordInput from '../components/PasswordInput';
import AuthButton from '../components/AuthButton';
import GoogleSignInButton from '../components/GoogleSignInButton';

export default function Login() {
  const { login, signInWithGoogle, oauthError, clearOauthError, navigateAuth } = useAuth();

  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState<boolean>(false);
  const [generalError, setGeneralError] = useState<string>('');
  // Shown once after the delete-account flow redirects here.
  const [accountDeleted, setAccountDeleted] = useState<boolean>(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('accountDeleted') === '1') setAccountDeleted(true);
  }, []);

  const validate = (): boolean => {
    const newErrors: { email?: string; password?: string } = {};
    if (!email.trim()) {
      newErrors.email = 'Email is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      newErrors.email = 'Please enter a valid email address';
    }

    if (!password) {
      newErrors.password = 'Password is required';
    } else if (password.length < 6) {
      newErrors.password = 'Password must be at least 6 characters';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleGoogleSignIn = async () => {
    if (isGoogleLoading || isLoading) return;
    setGeneralError('');
    if (clearOauthError) clearOauthError();
    setIsGoogleLoading(true);

    try {
      const res = await signInWithGoogle();
      if (res && !res.success && res.error) {
        setGeneralError(res.error);
        setIsGoogleLoading(false);
      }
      // On success, Supabase initiates OAuth redirection to Google consent screen
    } catch (err: any) {
      setGeneralError(err.message || 'Unable to connect to Google. Please try again.');
      setIsGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneralError('');
    if (clearOauthError) clearOauthError();

    if (!validate()) return;

    setIsLoading(true);
    try {
      const res = await login(email, password);
      if (res && res.error) {
        setGeneralError(res.error);
      }
    } catch (err: any) {
      setGeneralError('Invalid email or password. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const displayedError = generalError || oauthError;

  return (
    <AuthLayout
      headline={BRAND.tagline}
      picture={
        <>
          <AuthPhoto name="studio" size={[640, 853]} place="left" domain={{ icon: 'design', label: 'Design' }} />
          <AuthPhoto name="campus" size={[640, 853]} place="right" domain={{ icon: 'education', label: 'Education' }} />
          <AuthPhoto name="makerspace" size={[900, 1200]} place="front" domain={{ icon: 'tech', label: 'Tech' }} message="I can help with the wiring" />
        </>
      }
      title={`Sign in to ${BRAND.name}`}
    >
      {accountDeleted && !displayedError && (
        <div className="sinc-auth-notice" role="status">Your account and its data have been deleted.</div>
      )}
      {displayedError && <div className="auth-general-error auth-error-message" role="alert">{displayedError}</div>}

      <form onSubmit={handleSubmit} className="auth-form" noValidate>
        <AuthInput
          label="Email"
          id="email"
          type="email"
          autoComplete="email"
          placeholder="Enter your email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (errors.email) setErrors({ ...errors, email: '' });
          }}
          error={errors.email}
        />
        <PasswordInput
          label="Password"
          id="password"
          autoComplete="current-password"
          placeholder="Enter your password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (errors.password) setErrors({ ...errors, password: '' });
          }}
          error={errors.password}
        />
        <AuthButton type="submit" isLoading={isLoading}>
          Sign In
        </AuthButton>
      </form>

      <div className="login-forgot">
        <button type="button" className="auth-inline-link" onClick={() => navigateAuth('forgot-password')}>
          Forgot password?
        </button>
      </div>

      <div className="auth-divider">
        <span>or</span>
      </div>

      <GoogleSignInButton
        onClick={handleGoogleSignIn}
        isLoading={isGoogleLoading}
        disabled={isLoading}
        text="Continue with Google"
      />
      <button type="button" className="login-signup-btn" id="auth-switch-to-signup-btn" onClick={() => navigateAuth('signup')}>
        Create new account
      </button>
    </AuthLayout>
  );
}
