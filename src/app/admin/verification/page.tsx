import { Suspense } from 'react';
import { VerificationPage } from '@/admin/pages/VerificationPage';

export default function Page() {
  return (
    <Suspense>
      <VerificationPage />
    </Suspense>
  );
}
