import { handleAdminCall } from '@/admin/server';

export async function POST(req: Request, { params }: { params: Promise<{ call: string }> }) {
  return handleAdminCall(req, (await params).call);
}
