import React, { useId } from 'react';
import type { BirthDateParts } from '@sinc/shared';
import FieldError from './FieldError';

const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface BirthDateFieldsProps {
  value: BirthDateParts;
  onChange: (value: BirthDateParts) => void;
  error?: string;
}

/** Day, month and year lists. */
export default function BirthDateFields({ value, onChange, error }: BirthDateFieldsProps) {
  const noteId = useId();
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: thisYear - 1899 }, (_, i) => String(thisYear - i));

  const list = (part: keyof BirthDateParts, label: string, options: { value: string; label: string }[]) => (
    <select
      id={`birth-${part}`}
      className={`auth-input auth-select ${error ? 'error' : ''}`}
      aria-label={label}
      aria-invalid={!!error}
      aria-describedby={noteId}
      autoComplete={`bday-${part}`}
      data-empty={!value[part]}
      value={value[part]}
      onChange={(e) => onChange({ ...value, [part]: e.target.value })}
    >
      <option value="" disabled>{label}</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
  const plain = (values: string[]) => values.map((v) => ({ value: v, label: v }));

  return (
    <fieldset className="auth-field-group auth-birth-date">
      <legend className="auth-label">Date of birth</legend>
      <div className="auth-birth-date-lists">
        {list('day', 'Day', plain(DAYS))}
        {list('month', 'Month', MONTHS.map((label, i) => ({ value: String(i + 1), label })))}
        {list('year', 'Year', plain(years))}
      </div>
      {error ? <FieldError id={noteId} message={error} /> : <p id={noteId} className="auth-hint">Only you can see this. SINC is for people aged 18 and over.</p>}
    </fieldset>
  );
}
