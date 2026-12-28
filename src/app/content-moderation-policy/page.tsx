import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import ModerationContent from '@/components/legal/docs/ModerationContent';
import { LEGAL_LAST_UPDATED } from '@/lib/legal/documents';

export const metadata: Metadata = {
  title: 'Content Moderation, Reporting & Appeals',
  alternates: { canonical: '/content-moderation-policy' },
};

export default function ContentModerationPolicyPage() {
  return (
    <LegalPage title="Content Moderation, Reporting & Appeals" updated={LEGAL_LAST_UPDATED} activeSlug="moderation">
      <ModerationContent />
    </LegalPage>
  );
}
