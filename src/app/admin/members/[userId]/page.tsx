import { MemberPage } from '@/admin/pages/MemberPage';

export default async function Page({ params }: { params: Promise<{ userId: string }> }) {
  return <MemberPage userId={(await params).userId} />;
}
