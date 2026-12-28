import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import GrievanceContent from '@/components/legal/docs/GrievanceContent';
import { LEGAL_LAST_UPDATED } from '@/lib/legal/documents';

export const metadata: Metadata = {
  title: 'Grievance Redressal & Contact',
  alternates: { canonical: '/grievance-policy' },
};

export default function GrievancePolicyPage() {
  return (
    <LegalPage title="Grievance Redressal & Contact" updated={LEGAL_LAST_UPDATED} activeSlug="grievance">
      <GrievanceContent />
    </LegalPage>
  );
}
