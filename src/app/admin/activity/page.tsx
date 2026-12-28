import { Suspense } from 'react';
import { ActivityPage } from '@/admin/pages/ActivityPage';

export default function Page() {
  return (
    <Suspense>
      <ActivityPage />
    </Suspense>
  );
}
