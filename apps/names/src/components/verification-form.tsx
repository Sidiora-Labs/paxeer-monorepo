'use client';

import { useState, type ReactNode } from 'react';

export default function VerificationForm({ children }: { children: ReactNode }) {
  const [checking, setChecking] = useState(false);
  return (
    <form className="verification-form" method="get" onSubmit={() => setChecking(true)}>
      {children}
      <button className="primary-action" type="submit" disabled={checking}>
        Verify site
      </button>
      {checking && (
        <span className="field-hint" role="status">
          Checking the name proof. This may take up to 15 seconds.
        </span>
      )}
    </form>
  );
}
