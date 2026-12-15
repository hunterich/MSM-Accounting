import { Prisma } from '@prisma/client';
// Vendor model: code (required), name, category, email, phone, status (PartnerStatus)
// Unique: @@unique([organizationId, code])
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { readPartyBalances } from '@/lib/party-balances';
import { ApiError, err, listResponse, logAudit, ok, parsePaginationParams, validateForeignKey, parseSortParams, type SortDirection } from '@/lib/api-utils';
import { createVendorInputSchema } from '@/types/api';
import { withPermission } from '@/lib/authz';
import { readScope } from '@/lib/authz-read-scopes';

const VENDOR_SORTS: Record<string, (d: SortDirection) => Prisma.VendorOrderByWithRelationInput> = {
  code: (d: SortDirection) => ({ code: d }),
  name: (d: SortDirection) => ({ name: d }),
  category: (d: SortDirection) => ({ vendorCategory: { name: d } }),
};

export const runtime = 'nodejs';

async function buildVendorPayload(orgId: string | null, body: any) {
  if (!orgId) {
    throw new Error('Missing organization context');
  }

  const payload: any = {
    code: body.code,
    name: body.name,
    email: body.email || null,
    phone: body.phone || null,
    paymentTerms: body.paymentTerms || null,
    npwp: body.npwp || null,
    status: body.status,
    defaultApAccountId: body.defaultApAccountId || null,
  };

  if (body.categoryId !== undefined) {
    if (!body.categoryId) {
      payload.categoryId = null;
      payload.category = null;
    } else {
      await validateForeignKey(prisma.vendorCategory, { id: body.categoryId, organizationId: orgId, isActive: true }, 'Vendor category not found in organization');
      const category = await prisma.vendorCategory.findFirst({
        where: { id: body.categoryId, organizationId: orgId },
      });
      if (!category) {
        throw new ApiError('Vendor category not found in organization', 404);
      }
      payload.categoryId = category.id;
      payload.category = category.name;
      if (!payload.paymentTerms && category.defaultPaymentTerms) {
        payload.paymentTerms = category.defaultPaymentTerms;
      }
      if (!payload.defaultApAccountId && category.defaultApAccountId) {
        payload.defaultApAccountId = category.defaultApAccountId;
      }
    }
  } else if (body.category !== undefined) {
    payload.category = body.category || null;
  }

  return payload;
}

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission(readScope('vendors'), async function GET(req: NextRequest) {
  const orgId = req.headers.get('x-org-id');
  if (!orgId) return err('Unauthenticated', 401);

  const { searchParams, page, limit } = parsePaginationParams(req, { limit: 20, maxLimit: 100 });
  const search = searchParams.get('search');
  const status = searchParams.get('status'); // ACTIVE | INACTIVE
  const categoryId = searchParams.get('categoryId');

  const where: any = { organizationId: orgId };
  if (status !== 'ALL') where.status = status || 'ACTIVE';
  const category = searchParams.get('category');
  if (category) where.AND = [{ OR: [{ category }, { vendorCategory: { name: category } }] }];
  if (categoryId) where.categoryId = categoryId;
  if (search) where.OR = [
    { name:  { contains: search, mode: 'insensitive' } },
    { code:  { contains: search, mode: 'insensitive' } },
    { email: { contains: search, mode: 'insensitive' } },
    { category: { contains: search, mode: 'insensitive' } },
    { vendorCategory: { name: { contains: search, mode: 'insensitive' } } },
  ];

  const orderBy = parseSortParams(searchParams, VENDOR_SORTS, [{ name: 'asc' }, { id: 'asc' }]);
  // The displayed category uses the related name, falling back to legacy text.
  // Read only the sort keys across matching vendors before selecting a page;
  // sorting the fetched page or the relation alone loses legacy categories.
  let categoryPageIds: string[] | null = null;
  if (searchParams.get('sortBy') === 'category') {
    const candidates = await prisma.vendor.findMany({
      where, select: { id: true, category: true, vendorCategory: { select: { name: true } } },
    });
    const direction = searchParams.get('sortDir') === 'desc' ? -1 : 1;
    candidates.sort((a, b) => {
      const labelA = a.vendorCategory?.name || a.category || '';
      const labelB = b.vendorCategory?.name || b.category || '';
      return direction * (labelA.localeCompare(labelB, 'en') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    });
    categoryPageIds = candidates.slice((page - 1) * limit, page * limit).map(v => v.id);
  }
  const [rows, total] = await Promise.all([
    prisma.vendor.findMany({
      where: categoryPageIds ? { ...where, id: { in: categoryPageIds } } : where,
      skip: categoryPageIds ? 0 : (page - 1) * limit, take: limit,
      orderBy,
      include: {
        vendorCategory: {
          select: { id: true, name: true, code: true, defaultPaymentTerms: true, defaultApAccountId: true },
        },
      },
    }),
    prisma.vendor.count({ where }),
  ]);
  const positions = new Map(categoryPageIds?.map((id, index) => [id, index]));
  const data = categoryPageIds ? rows.sort((a, b) => positions.get(a.id)! - positions.get(b.id)!) : rows;

  // Opt-in: the vendor list's Open Balance column. Pickers skip the extra queries.
  if (['1', 'true'].includes(searchParams.get('withBalance') ?? '')) {
    const balances = await readPartyBalances(prisma, 'ap', orgId, data);
    return listResponse(data.map(v => ({ ...v, balance: balances.get(v.id) ?? 0 })), total, page, limit);
  }

  return listResponse(data, total, page, limit);
});

export const POST = withPermission({ module: 'AP_VENDORS', action: 'create' }, async function POST(req: NextRequest) {
  const orgId = req.headers.get('x-org-id');
  if (!orgId) return err('Unauthenticated', 401);

  const body = await req.json();
  const parsed = createVendorInputSchema.safeParse({
    ...body,
    status: typeof body.status === 'string' ? String(body.status).trim().toUpperCase() : body.status,
  });
  if (!parsed.success) return err(parsed.error.issues[0]?.message || 'Invalid vendor payload', 400);

  await validateForeignKey(prisma.account, { id: parsed.data.defaultApAccountId, organizationId: orgId, isActive: true }, 'A/P account not found in organization');
  const payload = await buildVendorPayload(orgId, {
    ...parsed.data,
    status: parsed.data.status ?? 'ACTIVE',
  });
  const vendor = await prisma.vendor.create({
    data: { ...payload, organizationId: orgId },
    include: {
      vendorCategory: {
        select: { id: true, name: true, code: true, defaultPaymentTerms: true, defaultApAccountId: true },
      },
    },
  });
  logAudit({ orgId, actorId: req.headers.get('x-user-id'), entityType: 'Vendor', entityId: vendor.id, action: 'CREATE', payload });
  return ok(vendor, 201);
});
