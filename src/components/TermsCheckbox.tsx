import React from 'react';

export const TERMS_ERROR = 'Confirm you are 18 or older and agree to the Terms and Privacy Policy';

interface TermsCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
  ref?: React.Ref<HTMLInputElement>;
}

/** The required 18+ and terms confirmation, used at sign-up and after a first Google sign-in. */
export default function TermsCheckbox({ checked, onChange, error, ref }: TermsCheckboxProps) {
  return (
    <div className="auth-field-group">
      <label className="auth-terms" htmlFor="acceptedTerms">
        <input
          ref={ref}
          id="acceptedTerms"
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          required
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'acceptedTerms-error' : undefined}
        />
        <span>
          I&rsquo;m 18 or older and agree to the{' '}
          <a href="/terms" target="_blank" rel="noreferrer">Terms</a> and{' '}
          <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>
        </span>
      </label>
      {error && (
        <span className="auth-error" id="acceptedTerms-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
