import { Suspense } from 'react';
import { ReportsPage } from '@/admin/pages/ReportsPage';

export default function Page() {
  return (
    <Suspense>
      <ReportsPage />
    </Suspense>
  );
}
