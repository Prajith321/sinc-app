import React from 'react';

/** Error text shown right under the input it is about. Point the input's aria-describedby at the id. */
export default function FieldError({ id, message }: { id: string; message?: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="sinc-field-error">
      {message}
    </p>
  );
}
