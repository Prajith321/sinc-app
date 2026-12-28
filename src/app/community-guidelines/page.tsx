import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import CommunityGuidelinesContent from '@/components/legal/docs/CommunityGuidelinesContent';
import { LEGAL_LAST_UPDATED } from '@/lib/legal/documents';

export const metadata: Metadata = { title: 'Community Guidelines', alternates: { canonical: '/community-guidelines' } };

export default function CommunityGuidelinesPage() {
  return (
    <LegalPage title="Community Guidelines" updated={LEGAL_LAST_UPDATED} activeSlug="community-guidelines">
      <CommunityGuidelinesContent />
    </LegalPage>
  );
}
