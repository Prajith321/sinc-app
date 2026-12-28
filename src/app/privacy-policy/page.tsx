import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import PrivacyContent from '@/components/legal/docs/PrivacyContent';
import { LEGAL_LAST_UPDATED } from '@/lib/legal/documents';

export const metadata: Metadata = { title: 'Privacy Policy', alternates: { canonical: '/privacy-policy' } };

export default function PrivacyPolicyPage() {
  return (
    <LegalPage title="Privacy Policy" updated={LEGAL_LAST_UPDATED} activeSlug="privacy">
      <PrivacyContent />
    </LegalPage>
  );
}
