import React, { useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { birthDateProblem, cleanUsername, toBirthDate, usernameProblem, type BirthDateParts } from '@sinc/shared';
import { useAuth } from '../context/AuthContext';
import AuthLayout, { AuthPhoto } from '../components/AuthLayout';
import AuthInput from '../components/AuthInput';
import BirthDateFields from '../components/BirthDateFields';
import PasswordInput from '../components/PasswordInput';
import AuthButton from '../components/AuthButton';
import GoogleSignInButton from '../components/GoogleSignInButton';
import TermsCheckbox, { TERMS_ERROR } from '../components/TermsCheckbox';
import { validatePassword, PASSWORD_POLICY_HINT } from '../lib/passwordPolicy';
import { isUsernameAvailable, suggestUsername } from '../lib/profileService';
import { USERNAME_TAKEN, USERNAME_UNCHECKED, useDebounced, useUsernameCheck } from '../lib/useUsernameCheck';

interface SignUpErrors {
  name?: string;
  email?: string;
  password?: string;
  birthDate?: string;
  username?: string;
  acceptedTerms?: string;
}

export default function SignUp() {
  const { signup, signInWithGoogle, oauthError, clearOauthError, navigateAuth } = useAuth();

  const [name, setName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [birthDate, setBirthDate] = useState<BirthDateParts>({ day: '', month: '', year: '' });
  // null until the member types their own: the username then follows the full name.
  const [ownUsername, setOwnUsername] = useState<string | null>(null);
  const [acceptedTerms, setAcceptedTerms] = useState<boolean>(false);
  const termsRef = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<SignUpErrors>({});
  const [apiError, setApiError] = useState<string>('');
  const [confirmationEmail, setConfirmationEmail] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState<boolean>(false);

  const settledName = useDebounced(name.trim());
  const suggestion = useQuery({
    queryKey: ['username-suggestion', settledName],
    queryFn: () => suggestUsername(settledName),
    enabled: ownUsername === null && Boolean(settledName),
    placeholderData: keepPreviousData,
    staleTime: 0
  });
  const username = ownUsername ?? (name.trim() && suggestion.data ? suggestion.data : '');
  const usernameCheck = useUsernameCheck(username);
  const usernameError = errors.username || (['invalid', 'taken', 'failed'].includes(usernameCheck.state) ? usernameCheck.message : '');

  const validate = (): boolean => {
    const newErrors: SignUpErrors = {};
    if (!name.trim()) {
      newErrors.name = 'Full name is required';
    }

    if (!email.trim()) {
      newErrors.email = 'Email is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      newErrors.email = 'Please enter a valid email address';
    }

    if (!password) {
      newErrors.password = 'Password is required';
    } else {
      const passwordError = validatePassword(password);
      if (passwordError) {
        newErrors.password = passwordError;
      }
    }

    const birthDateError = birthDateProblem(birthDate);
    if (birthDateError) newErrors.birthDate = birthDateError;

    // Without a name there is nothing to make a username from yet, and the name already has its own message.
    const usernameRuleError = ownUsername === null ? '' : usernameProblem(ownUsername);
    if (usernameRuleError) newErrors.username = usernameRuleError;

    if (!acceptedTerms) {
      newErrors.acceptedTerms = TERMS_ERROR;
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleGoogleSignUp = async () => {
    if (isGoogleLoading || isLoading) return;
    // Google sign-up skips the form, so it needs the same confirmation.
    if (!acceptedTerms) {
      setErrors((prev) => ({ ...prev, acceptedTerms: TERMS_ERROR }));
      termsRef.current?.focus();
      return;
    }
    setApiError('');
    if (clearOauthError) clearOauthError();
    setIsGoogleLoading(true);

    try {
      const res = await signInWithGoogle(true);
      if (res && !res.success && res.error) {
        setApiError(res.error);
        setIsGoogleLoading(false);
      }
    } catch (err: any) {
      setApiError(err.message || 'Unable to connect to Google.');
      setIsGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError('');
    if (clearOauthError) clearOauthError();
    if (!validate()) return;

    setIsLoading(true);
    try {
      // The name may have changed a moment ago, before its suggestion arrived.
      const upToDate = settledName === name.trim() && suggestion.data && !suggestion.isPlaceholderData;
      let chosen: string;
      try {
        chosen = ownUsername ?? (upToDate ? suggestion.data! : await suggestUsername(name.trim()));
        if (!(await isUsernameAvailable(chosen))) {
          setOwnUsername(chosen);
          setErrors({ username: USERNAME_TAKEN });
          return;
        }
      } catch (err) {
        console.error('[SignUp] Username check failed:', err);
        setErrors({ username: USERNAME_UNCHECKED });
        return;
      }

      const res = await signup({ name: name.trim(), email: email.trim(), password, username: chosen, dateOfBirth: toBirthDate(birthDate)! });
      if (res?.requiresEmailConfirmation) {
        // Case B: Email confirmation required
        setConfirmationEmail(email.trim());
      } else if (res && !res.success && res.error) {
        // Show a problem with the address next to the address.
        if (/already (been )?registered|already exists/i.test(res.error)) {
          setErrors({ email: 'An account with this email already exists. Try signing in.' });
        } else if (/database error/i.test(res.error) && !(await isUsernameAvailable(chosen))) {
          // Someone took it between the check and the sign-up.
          setOwnUsername(chosen);
          setErrors({ username: USERNAME_TAKEN });
        } else {
          setApiError(res.error);
        }
      }
    } catch (err: any) {
      setApiError(err.message || 'Unable to create account');
    } finally {
      setIsLoading(false);
    }
  };

  const displayedError = apiError || oauthError;

  const signInButton = (
    <button type="button" className="login-signup-btn" id="auth-switch-to-signin-btn" onClick={() => navigateAuth('login')}>
      {confirmationEmail ? 'Back to Sign In' : 'I already have an account'}
    </button>
  );

  const layout = {
    headline: 'Find people to build with',
    picture: <AuthPhoto name="meetup" size={[1280, 853]} place="wide" domain={{ icon: 'business', label: 'Business' }} message="Can I join your project?" />,
  };

  if (confirmationEmail) {
    return (
      <AuthLayout {...layout} title="Check your email">
        <p className="login-intro" role="status">
          We sent a link to <strong>{confirmationEmail}</strong>. Open it to confirm your account, then sign in.
        </p>
        {signInButton}
      </AuthLayout>
    );
  }

  return (
    <AuthLayout {...layout} onBack={() => navigateAuth('login')} title="Create your account" intro="Share your work, join communities and message the people you meet.">
      {displayedError && <div className="auth-general-error" role="alert">{displayedError}</div>}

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
          autoComplete="new-password"
          placeholder="Create a password"
          hint={PASSWORD_POLICY_HINT}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (errors.password) setErrors({ ...errors, password: '' });
          }}
          error={errors.password}
        />

        <BirthDateFields
          value={birthDate}
          onChange={(value) => {
            setBirthDate(value);
            if (errors.birthDate) setErrors({ ...errors, birthDate: '' });
          }}
          error={errors.birthDate}
        />

        <AuthInput
          label="Full name"
          id="name"
          autoComplete="name"
          placeholder="Enter your full name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) setErrors({ ...errors, name: '' });
          }}
          error={errors.name}
        />

        <AuthInput
          label="Username"
          id="username"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={30}
          placeholder="Made from your name"
          value={username}
          onChange={(e) => {
            setOwnUsername(cleanUsername(e.target.value));
            if (errors.username) setErrors({ ...errors, username: '' });
          }}
          // Left empty: go back to the one made from the name.
          onBlur={() => ownUsername === '' && setOwnUsername(null)}
          error={usernameError}
          hint={usernameCheck.message || 'We make one from your name. You can change it.'}
          hintTone={usernameCheck.state === 'available' ? 'success' : undefined}
        />

        <TermsCheckbox
          ref={termsRef}
          checked={acceptedTerms}
          onChange={(checked) => {
            setAcceptedTerms(checked);
            if (errors.acceptedTerms) setErrors({ ...errors, acceptedTerms: '' });
          }}
          error={errors.acceptedTerms}
        />

        <AuthButton type="submit" isLoading={isLoading} id="signup-submit-btn">
          Create Account
        </AuthButton>
      </form>

      <div className="auth-divider">
        <span>or</span>
      </div>

      <GoogleSignInButton
        onClick={handleGoogleSignUp}
        isLoading={isGoogleLoading}
        disabled={isLoading}
        text="Continue with Google"
      />
      {signInButton}
    </AuthLayout>
  );
}
