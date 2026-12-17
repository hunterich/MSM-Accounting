import { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { err, listResponse, ok, parsePaginationParams, requireOrg, validateForeignKey, logAuditTx, parseSortParams, type SortDirection } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { readScope } from '@/lib/authz-read-scopes';
import { assetInputSchema } from '@/types/api';
import { nextAssetNumber } from '@/lib/asset-purchases';

const ASSET_SORTS: Record<string, (d: SortDirection) => Prisma.AssetOrderByWithRelationInput> = {
  assetNo: (d: SortDirection) => ({ assetNo: d }),
  name: (d: SortDirection) => ({ name: d }),
};

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission(readScope('assets'), async function GET(req: NextRequest) {
  const orgId = requireOrg(req);
  const { searchParams, page, limit } = parsePaginationParams(req, { limit: 20, maxLimit: 100 });
  const status = searchParams.get('status');
  const categoryId = searchParams.get('categoryId');
  const search = searchParams.get('search');

  const where: any = { organizationId: orgId, deletedAt: null };
  if (status) where.status = status;
  if (categoryId) where.categoryId = categoryId;
  if (search) {
    where.OR = [
      { assetNo: { contains: search, mode: 'insensitive' } },
      { name: { contains: search, mode: 'insensitive' } },
      { serialNumber: { contains: search, mode: 'insensitive' } },
    ];
  }

  const [data, total] = await Promise.all([
    prisma.asset.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: parseSortParams(searchParams, ASSET_SORTS, [{ createdAt: 'desc' }, { id: 'desc' }]),
      include: { category: { select: { id: true, name: true } }, purchaseLine: { select: { billId: true, bill: { select: { id: true, number: true, status: true } } } } },
    }),
    prisma.asset.count({ where }),
  ]);

  return listResponse(data, total, page, limit);
});

export const POST = withPermission({ module: 'GL_JOURNAL', action: 'create' }, async function POST(req: NextRequest) {
  const orgId = requireOrg(req);
  const body = await req.json();
  const parsed = assetInputSchema.safeParse({ ...body, organizationId: orgId });
  if (!parsed.success) {
    return err(parsed.error.issues[0]?.message || 'Invalid payload', 400);
  }

  // Tenant-isolation guard: the category must belong to this org.
  await validateForeignKey(
    prisma.assetCategory,
    { id: parsed.data.categoryId, organizationId: orgId },
    'Asset category not found in organization',
  );

  const asset = await prisma.$transaction(async (tx: any) => {
    // Generate asset number
    const assetNo = await nextAssetNumber(tx, orgId);

    const created = await tx.asset.create({
      data: {
        organizationId: orgId,
        assetNo,
        name: parsed.data.name,
        description: parsed.data.description,
        categoryId: parsed.data.categoryId,
        acquisitionDate: new Date(parsed.data.acquisitionDate),
        acquisitionCost: parsed.data.acquisitionCost,
        depreciationMethod: parsed.data.depreciationMethod,
        usefulLifeMonths: parsed.data.usefulLifeMonths,
        salvageValue: parsed.data.salvageValue,
        bookValue: parsed.data.acquisitionCost,
        location: parsed.data.location,
        custodian: parsed.data.custodian,
        department: parsed.data.department,
        serialNumber: parsed.data.serialNumber,
        vendor: parsed.data.vendor,
        status: 'DRAFT',
      },
      include: { category: { select: { id: true, name: true } } },
    });
    await logAuditTx(tx, {
      orgId,
      actorId: req.headers.get('x-user-id'),
      entityType: 'Asset',
      entityId: created.id,
      action: 'CREATE',
      payload: { assetNo: created.assetNo, name: created.name },
    });
    return created;
  });

  return ok(asset, 201);
});
