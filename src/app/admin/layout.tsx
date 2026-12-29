import type { Metadata } from 'next';
import { AdminGate } from '@/admin/AdminGate';
import '@/styles/admin.css';

// No title: the page says nothing about itself until the visitor is let in.
export const metadata: Metadata = { robots: { index: false, follow: false, nocache: true } };
export const dynamic = 'force-dynamic';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminGate>{children}</AdminGate>;
}
