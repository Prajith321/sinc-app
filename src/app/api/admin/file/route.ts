import { handleReportedFile } from '@/admin/server';

export function POST(req: Request) {
  return handleReportedFile(req);
}
