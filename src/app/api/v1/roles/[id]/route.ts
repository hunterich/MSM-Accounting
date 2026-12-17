import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ApiError, ok, err, requireAuth, logAuditTx } from '@/lib/api-utils';
import { withPermission, authActor } from '@/lib/authz';
import { corsPreflightResponse } from '@/lib/cors';
import { updateRoleInputSchema } from '@/types/api';
import { normalizePermissionMatrix, roleGrantsSettingsEdit } from '@/lib/rbac/role-permissions';
import type { ModuleKey } from '@prisma/client';
import { scheduleValidationError } from '@/lib/access-schedule';

export const runtime = 'nodejs';
export function OPTIONS() { return corsPreflightResponse(); }

// Will the org still have an active member whose role can administer settings,
// if role `changedRoleId` ends up with (nextRoleType, nextRows)? Prevents lockout.
async function orgRetainsAdmin(
  orgId: string,
  changedRoleId: string,
  nextRoleType: string,
  nextRows: Array<{ moduleKey: ModuleKey; canEdit?: boolean }>,
): Promise<boolean> {
  const roles = await prisma.role.findMany({
    // An "active admin member" requires an active membership AND an active user
    // account — a deactivated user (User.status !== ACTIVE) must not keep a role
    // counting as admin-capable, or the org could be locked out behind a dead login.
    where: { organizationId: orgId, isActive: true, memberships: { some: { isActive: true, user: { status: 'ACTIVE' } } } },
    include: { permissions: { where: { moduleKey: 'SETTINGS' }, select: { moduleKey: true, canEdit: true } } },
  });
  return roles.some((r) =>
    r.id === changedRoleId
      ? roleGrantsSettingsEdit(nextRoleType, nextRows)
      : roleGrantsSettingsEdit(r.roleType, r.permissions),
  );
}

export const PUT = withPermission({ module: 'SETTINGS', action: 'edit' }, async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { orgId, userId } = requireAuth(req);
  const { id } = await params;
  const existing = await prisma.role.findFirst({ where: { id, organizationId: orgId }, include: { permissions: true } });
  if (!existing) return err('Role not found', 404);

  const parsed = updateRoleInputSchema.safeParse(await req.json());
  if (!parsed.success) return err(parsed.error.issues[0]?.message || 'Invalid role payload', 400);
  const d = parsed.data;
  // Validate the MERGED schedule: PATCH-like edits must not leave half a window.
  const scheduleError = scheduleValidationError({
    allowedDays: d.allowedDays === undefined ? existing.allowedDays : d.allowedDays,
    startTime: d.startTime === undefined ? existing.startTime : d.startTime,
    endTime: d.endTime === undefined ? existing.endTime : d.endTime,
  });
  if (scheduleError) return err(scheduleError, 400);

  const nextType = d.roleType ?? existing.roleType;
  const nextRows = d.permissions !== undefined
    ? normalizePermissionMatrix(d.permissions as never)
    : existing.permissions.map((p) => ({ moduleKey: p.moduleKey, canView: p.canView, canCreate: p.canCreate, canEdit: p.canEdit, canDelete: p.canDelete, canApprove: p.canApprove }));
  const nextActive = d.isActive ?? existing.isActive;

  // Privilege-escalation guard: only an ADMIN actor may leave a role
  // admin-capable (ADMIN type or SETTINGS.canEdit grants a full check-bypass).
  if (roleGrantsSettingsEdit(nextType, nextRows) && authActor(req).roleType !== 'ADMIN') {
    return err('Only an administrator can manage an admin-level role', 403);
  }

  // Lockout guard: only worth checking when this role would lose admin-capability
  // (deactivated, or no longer grants SETTINGS edit).
  if (!nextActive || !roleGrantsSettingsEdit(nextType, nextRows)) {
    const retains = await orgRetainsAdmin(orgId, id, nextActive ? nextType : 'NONE', nextActive ? nextRows : []);
    if (!retains) return err('This change would leave the organization with no administrator', 409);
  }

  await prisma.$transaction(async (tx) => {
    if (d.allowedDays !== undefined || d.startTime !== undefined || d.endTime !== undefined) {
      // Serialize partial schedule edits. Two individually valid edits must
      // not combine into an invalid/equal-time window and lock the role out.
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Role" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`);
      const current = await tx.role.findUnique({ where: { id } });
      if (!current) throw new ApiError('Role not found', 404);
      const conflict = scheduleValidationError({
        allowedDays: d.allowedDays === undefined ? current.allowedDays : d.allowedDays,
        startTime: d.startTime === undefined ? current.startTime : d.startTime,
        endTime: d.endTime === undefined ? current.endTime : d.endTime,
      });
      if (conflict) throw new ApiError(conflict, 400);
    }
    await tx.role.update({
      where: { id },
      data: {
        name: d.name ?? undefined,
        roleType: d.roleType ?? undefined,
        invoiceAccessScope: d.invoiceAccessScope ?? undefined,
        isActive: d.isActive ?? undefined,
        allowedDays: d.allowedDays === undefined ? undefined : (d.allowedDays === null ? Prisma.JsonNull : (d.allowedDays as Prisma.InputJsonValue)),
        startTime: d.startTime === undefined ? undefined : d.startTime,
        endTime: d.endTime === undefined ? undefined : d.endTime,
      },
    });
    if (d.permissions !== undefined) {
      for (const m of nextRows) {
        await tx.rolePermission.upsert({
          where: { roleId_moduleKey: { roleId: id, moduleKey: m.moduleKey as ModuleKey } },
          create: { roleId: id, moduleKey: m.moduleKey as ModuleKey, canView: m.canView, canCreate: m.canCreate, canEdit: m.canEdit, canDelete: m.canDelete, canApprove: m.canApprove },
          update: { canView: m.canView, canCreate: m.canCreate, canEdit: m.canEdit, canDelete: m.canDelete, canApprove: m.canApprove },
        });
      }
    }
    await logAuditTx(tx, { orgId, actorId: userId, entityType: 'Role', entityId: id, action: 'UPDATE', payload: { name: d.name } });
  });
  const updated = await prisma.role.findUnique({ where: { id }, include: { permissions: true } });
  return ok(updated);
});

export const DELETE = withPermission({ module: 'SETTINGS', action: 'delete' }, async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { orgId, userId } = requireAuth(req);
  const { id } = await params;
  const role = await prisma.role.findFirst({
    where: { id, organizationId: orgId },
    include: { _count: { select: { memberships: { where: { isActive: true } } } } },
  });
  if (!role) return err('Role not found', 404);
  if (role.roleType === 'ADMIN') return err('The Admin role cannot be deleted', 409);
  if (role._count.memberships > 0) return err('Reassign users off this role before deleting it', 409);
  await prisma.$transaction(async (tx) => {
    await tx.role.delete({ where: { id } });
    await logAuditTx(tx, { orgId, actorId: userId, entityType: 'Role', entityId: id, action: 'DELETE', payload: { name: role.name } });
  });
  return ok({ id });
});
