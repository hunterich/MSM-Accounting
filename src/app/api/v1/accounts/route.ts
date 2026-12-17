import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { ok, err, listResponse, parsePaginationParams, unexpectedErrorResponse, logAuditTx } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { readScope } from '@/lib/authz-read-scopes';
import { createAccountInputSchema } from '@/types/api';
import { listPartyControlAccountIds } from '@/lib/control-account-guard';
import {
  fromPrismaAccountType,
  fromPrismaNormalSide,
  getAccountLevel,
  getNormalSideByType,
  toPrismaAccountType,
  toPrismaNormalSide,
  validateAccountState,
} from '@/lib/account-rules';

export const runtime = 'nodejs';

const accountRuleSelect = {
  id: true,
  code: true,
  name: true,
  type: true,
  parentId: true,
  level: true,
  isPostable: true,
  isActive: true,
  reportGroup: true,
  reportSubGroup: true,
  cashFlowClass: true,
  normalSide: true,
  hasPostings: true,
};

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission(readScope('accounts'), async function GET(req: NextRequest) {
  const orgId = req.headers.get('x-org-id');
  if (!orgId) return err('Unauthenticated', 401);
  // maxLimit is 1000, not 100: the chart of accounts is a bounded reference list
  // that every posting form needs in full, and a silently truncated list makes
  // account-default resolution pick the wrong account. The page default stays 20
  // for callers that really are paging.
  const { searchParams, page, limit } = parsePaginationParams(req, { limit: 20, maxLimit: 1000 });
  const type = searchParams.get('type');
  const search = searchParams.get('search');
  const where: any = { organizationId: orgId };
  if (type) where.type = toPrismaAccountType(type as Parameters<typeof toPrismaAccountType>[0]);
  if (search) where.OR = [
    { name: { contains: search, mode: 'insensitive' } },
    { code: { contains: search, mode: 'insensitive' } },
  ];
  const [data, total] = await Promise.all([
    prisma.account.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { code: 'asc' },
      include: {
        _count: { select: { children: true } },
        journalLines: {
          where: { entry: { status: 'POSTED' } },
          select: { id: true },
          take: 1,
        },
      },
    }),
    prisma.account.count({ where }),
  ]);
  if (searchParams.get('withControlFlags') !== '1') return listResponse(data, total, page, limit);
  const controlIds = await listPartyControlAccountIds(prisma, orgId);
  return listResponse(data.map(account => ({ ...account, isPartyControlAccount: controlIds.has(account.id) })), total, page, limit);
});

export const POST = withPermission({ module: 'GL_COA', action: 'create' }, async (req: NextRequest) => {
  const orgId = req.headers.get('x-org-id');
  if (!orgId) return err('Unauthenticated', 401);

  try {
    const body = await req.json();
    if (body?.organizationId && body.organizationId !== orgId) {
      return err('organizationId does not match current session', 403);
    }

    const parsed = createAccountInputSchema.safeParse({
      ...body,
      organizationId: orgId,
    });

    if (!parsed.success) {
      return err(parsed.error.issues[0]?.message || 'Invalid account payload', 400);
    }

    const accounts = await prisma.account.findMany({
      where: { organizationId: orgId },
      select: accountRuleSelect,
    });
    const validationAccounts = accounts.map((account) => ({
      ...account,
      type: fromPrismaAccountType(account.type),
      normalSide: fromPrismaNormalSide(account.normalSide),
    }));

    const payload = parsed.data;
    const normalSide = getNormalSideByType(payload.type);
    const nextAccount = {
      code: payload.code,
      name: payload.name,
      type: payload.type,
      parentId: payload.parentId ?? null,
      isPostable: payload.isPostable,
      isActive: payload.isActive,
      reportGroup: payload.reportGroup || null,
      reportSubGroup: payload.reportSubGroup || null,
      cashFlowClass: payload.cashFlowClass ?? null,
      normalSide,
    };

    const allowedCashFlowTypes: Record<string, string[]> = { CASH: ['Asset'], OPERATING: ['Asset', 'Liability', 'Equity', 'Revenue', 'Expense'], FIXED_ASSET: ['Asset'], ACCUMULATED_DEPRECIATION: ['Asset'], LONG_TERM_LIABILITY: ['Liability'], DEPRECIATION_EXPENSE: ['Expense'] };
    if (nextAccount.cashFlowClass && !allowedCashFlowTypes[nextAccount.cashFlowClass]?.includes(nextAccount.type)) {
      return err('Cash flow classification is incompatible with account type.', 400);
    }

    const errors = validateAccountState(nextAccount, validationAccounts);
    if (Object.keys(errors).length > 0) {
      return err(Object.values(errors)[0], 400);
    }

    const account = await prisma.$transaction(async (tx) => {
      const account = await tx.account.create({
        data: {
          ...nextAccount,
          organizationId: orgId,
          // toPrisma* helpers return plain string; cast to the generated enums.
          type: toPrismaAccountType(nextAccount.type) as Prisma.AccountUncheckedCreateInput['type'],
          normalSide: toPrismaNormalSide(nextAccount.normalSide) as Prisma.AccountUncheckedCreateInput['normalSide'],
          level: getAccountLevel(nextAccount.parentId, validationAccounts),
        },
      });
      await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'Account', entityId: account.id, action: 'CREATE', payload: body });
      return account;
    });

    return ok(account, 201);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return err('Account code must be unique.', 409);
    }

    return unexpectedErrorResponse(error);
  }
});
