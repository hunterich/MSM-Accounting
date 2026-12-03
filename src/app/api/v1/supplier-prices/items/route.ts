import type { NextRequest } from 'next/server';
import { ok, requireOrg } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { corsPreflightResponse } from '@/lib/cors';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'AP_VENDORS', action: 'view' }, async (req: NextRequest) => {
  const organizationId = requireOrg(req);
  const items = await prisma.item.findMany({
    where: { organizationId, isActive: true },
    select: { id: true, name: true, sku: true, unit: true },
    orderBy: { sku: 'asc' },
  });
  return ok(items);
});
