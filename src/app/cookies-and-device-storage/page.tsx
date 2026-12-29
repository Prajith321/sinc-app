import type { Metadata } from 'next';
import LegalPage from '@/components/legal/LegalPage';
import DeviceStorageContent from '@/components/legal/docs/DeviceStorageContent';
import { LEGAL_LAST_UPDATED } from '@/lib/legal/documents';

export const metadata: Metadata = {
  title: 'Cookies & Device Storage Notice',
  alternates: { canonical: '/cookies-and-device-storage' },
};

export default function CookiesAndDeviceStoragePage() {
  return (
    <LegalPage title="Cookies & Device Storage Notice" updated={LEGAL_LAST_UPDATED} activeSlug="device-storage">
      <DeviceStorageContent />
    </LegalPage>
  );
}
