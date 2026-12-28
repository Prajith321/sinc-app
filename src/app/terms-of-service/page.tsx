import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import TermsContent from '@/components/legal/docs/TermsContent';
import { LEGAL_LAST_UPDATED } from '@/lib/legal/documents';

export const metadata: Metadata = { title: 'Terms of Service', alternates: { canonical: '/terms-of-service' } };

export default function TermsOfServicePage() {
  return (
    <LegalPage title="Terms of Service" updated={LEGAL_LAST_UPDATED} activeSlug="terms">
      <TermsContent />
    </LegalPage>
  );
}
