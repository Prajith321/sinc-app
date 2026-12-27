import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { BRAND } from '@sinc/shared';
import { useAuth } from '../context/AuthContext';
import AuthInput from '../components/AuthInput';
import PasswordInput from '../components/PasswordInput';
import AuthButton from '../components/AuthButton';
import GoogleSignInButton from '../components/GoogleSignInButton';
import BrandLogo from '../components/brand/BrandLogo';
import DomainGlyph from '../components/common/DomainGlyph';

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
    <div className="login-page">
      <section className="login-story" aria-label={`About ${BRAND.name}`}>
        <BrandLogo size={44} variant="lockup" />
        <p className="login-headline">{BRAND.tagline}</p>
        {/* Decorative: the photos are generated, not SINC members. */}
        <div className="login-collage" aria-hidden="true">
          <div className="login-photos">
            <figure className="login-photo login-photo--left">
              <img src="/images/login/studio.webp" alt="" width={640} height={853} loading="lazy" decoding="sync" draggable={false} />
              <span className="login-chip"><DomainGlyph iconType="design" />Design</span>
            </figure>
            <figure className="login-photo login-photo--right">
              <img src="/images/login/campus.webp" alt="" width={640} height={853} loading="lazy" decoding="sync" draggable={false} />
              <span className="login-chip"><DomainGlyph iconType="education" />Education</span>
            </figure>
            <figure className="login-photo login-photo--front">
              <img src="/images/login/makerspace.webp" alt="" width={900} height={1200} loading="lazy" decoding="sync" draggable={false} />
              <span className="login-chip"><DomainGlyph iconType="tech" />Tech</span>
              <span className="login-message">I can help with the wiring</span>
            </figure>
          </div>
        </div>
      </section>

      <section className="login-panel" aria-labelledby="login-title">
        <div className="login-form-area">
          <h1 className="login-title" id="login-title">Sign in to {BRAND.name}</h1>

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
        </div>

        <nav className="login-legal" aria-label="Legal">
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/child-safety">Child safety</Link>
        </nav>
      </section>
    </div>
  );
}
