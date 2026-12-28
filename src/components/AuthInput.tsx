import React, { useId } from 'react';
import FieldError from './FieldError';

export interface AuthInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  id?: string;
  error?: string;
  /** Help shown under the field until there is an error. */
  hint?: string;
  hintTone?: 'success';
  children?: React.ReactNode;
}

export default function AuthInput({
  label,
  id,
  type = 'text',
  placeholder,
  value,
  onChange,
  error,
  hint,
  hintTone,
  children,
  ...props
}: AuthInputProps) {
  const errorId = useId();
  const hintId = useId();
  return (
    <div className="auth-field-group">
      {label && (
        <label htmlFor={id} className="auth-label">
          {label}
        </label>
      )}
      <div className="auth-input-wrapper">
        <input
          id={id}
          type={type}
          placeholder={placeholder}
          value={value}
          onChange={onChange}
          className={`auth-input ${error ? 'error' : ''}`}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : hint ? hintId : undefined}
          {...props}
        />
        {children}
      </div>
      <FieldError id={errorId} message={error} />
      {hint && !error && <p id={hintId} className="auth-hint" data-tone={hintTone} aria-live="polite">{hint}</p>}
    </div>
  );
}
