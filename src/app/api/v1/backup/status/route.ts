import { prisma } from '@/lib/prisma';
import { ok } from '@/lib/api-utils';
import { withPlatformAdmin } from '@/lib/authz';
import { corsPreflightResponse } from '@/lib/cors';

export const runtime = 'nodejs';

export function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPlatformAdmin(async function GET() {
  const [lastSuccess, latest] = await Promise.all([
    prisma.backupRecord.findFirst({
      where: { status: 'SUCCESS' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
    prisma.backupRecord.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, status: true },
    }),
  ]);
  return ok({ lastSuccess: lastSuccess?.createdAt ?? null, latest });
});
