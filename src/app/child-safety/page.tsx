import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import ChildSafetyContent from '@/components/legal/docs/ChildSafetyContent';
import { LEGAL_LAST_UPDATED } from '@/lib/legal/documents';

export const metadata: Metadata = { title: 'Child Safety Standards', alternates: { canonical: '/child-safety' } };

export default function ChildSafetyPage() {
  return (
    <LegalPage title="Child Safety Standards" updated={LEGAL_LAST_UPDATED} activeSlug="child-safety">
      <ChildSafetyContent />
    </LegalPage>
  );
}
