import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import DataDeletionContent from '@/components/legal/docs/DataDeletionContent';
import { LEGAL_LAST_UPDATED } from '@/lib/legal/documents';

export const metadata: Metadata = {
  title: 'Data Deletion & Retention Policy',
  alternates: { canonical: '/data-deletion-policy' },
};

export default function DataDeletionPolicyPage() {
  return (
    <LegalPage title="Data Deletion & Retention Policy" updated={LEGAL_LAST_UPDATED} activeSlug="data-deletion">
      <DataDeletionContent />
    </LegalPage>
  );
}
