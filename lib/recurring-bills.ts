import { recurringBillAmounts } from './recurring-document-totals';
import { nextNumber } from '@/lib/api-utils';
import { billingDay, nextRecurringDate } from './billing-calendar';
import { advisoryLockKey } from './advisory-lock';
import { prisma } from '@/lib/prisma';
import { logAuditTx } from '@/lib/api-utils';
import { routeForApproval } from '@/lib/approval/engine';
import { resolveRequesterId } from '@/lib/approval/requester';
import { postBillToLedger } from '@/lib/bill-posting';
import { assertPeriodOpen } from '@/lib/period-guard';
import { assertItemsActive } from '@/lib/item-availability';

type GenerateResult =
  | { ok: true; templateId: string; billId: string; billNumber: string }
  | { ok: false; templateId: string; error: string }
  | { ok: true; templateId: string; skipped: true };

/**
 * Generates a single Bill from a recurring-expense template.
 * Runs inside its own transaction to isolate failures per template.
 */
async function generateFromTemplate(
  orgId: string,
  templateId: string,
  userId: string,
  today: Date,
  expectedRunDate: Date,
  actorId: string | null,
): Promise<GenerateResult> {
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${advisoryLockKey('recurring-bill:' + templateId)})`;
      const template = await tx.recurringBill.findFirst({
        where: { id: templateId, organizationId: orgId },
        include: { lines: true },
      });

      if (!template) throw new Error('Template not found');
      if (template.status !== 'ACTIVE' || template.nextRunDate > today || template.nextRunDate.getTime() !== expectedRunDate.getTime()) return null;
      if (template.endDate && template.nextRunDate > template.endDate) {
        await tx.recurringBill.update({ where: { id: template.id }, data: { status: 'ENDED' } });
        return null;
      }
      await assertItemsActive(tx, orgId, template.lines.map((line) => line.itemId));

      const billNumber = await nextNumber(tx, 'Bill', 'number', 'BILL', orgId);

      const issueDate = new Date(template.nextRunDate);
      const dueDate = new Date(template.nextRunDate);
      dueDate.setDate(dueDate.getDate() + 30);

      const bill = await tx.bill.create({
        data: {
          organizationId: orgId,
          number: billNumber,
          vendorId: template.vendorId,
          issueDate,
          dueDate,
          // autoPost templates produce an OPEN (payable) bill; otherwise a
          // DRAFT for review before it enters AP aging.
          status: template.autoPost ? 'OPEN' : 'DRAFT',
          recurringBillId: template.id,
          notes: template.notes || null,
          ...recurringBillAmounts(template),
        },
        include: { lines: true, charges: true },
      });

      // Gate the auto-posted bill through the approval engine. An autoPost
      // template creates a live OPEN (payable) bill; if ap_bills approval is
      // required this must instead be HELD (PENDING_APPROVAL) so it does not
      // enter AP aging and skip the gate. DRAFT bills (autoPost false) never go live.
      if (template.autoPost) {
        const routed = await routeForApproval(tx, {
          orgId,
          userId,
          documentType: 'BILL',
          documentId: bill.id,
        });
        if (routed) {
          await tx.bill.update({
            where: { id: bill.id },
            data: { status: 'PENDING_APPROVAL', updatedAt: new Date() },
          });
        } else {
          // Approval off / not required → the OPEN bill is live (in AP aging),
          // so its GL must actually post. Mirrors the BILL finalizer: assert the
          // period, then post inventory/expense/AP. postBillToLedger needs the
          // bill with its saved lines. A locked period aborts this template.
          await assertPeriodOpen(tx, orgId, new Date(issueDate));
          await postBillToLedger(tx, orgId, bill);
        }
      }

      // Advance nextRunDate
      const newNextRunDate = nextRecurringDate(
        new Date(template.nextRunDate),
        template.frequency,
        template.dayOfMonth,
      );

      const shouldEnd =
        template.endDate !== null &&
        template.endDate !== undefined &&
        newNextRunDate > new Date(template.endDate);

      await tx.recurringBill.update({
        where: { id: template.id },
        data: {
          nextRunDate: newNextRunDate,
          status: shouldEnd ? 'ENDED' : 'ACTIVE',
          updatedAt: new Date(),
        },
      });

      // Audit row commits with the generated document (issue #237).
      await logAuditTx(tx, {
        orgId,
        actorId,
        entityType: 'Bill',
        entityId: bill.id,
        action: 'CREATE',
        payload: { number: bill.number, recurringBillId: template.id, source: 'CRON' },
      });

      return { billId: bill.id, billNumber: bill.number };
    });

    return result ? { ok: true, templateId, ...result } : { ok: true, templateId, skipped: true };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown error';
    return { ok: false, templateId, error: message };
  }
}

// ─── Route ───────────────────────────────────────────────────────────────────

export async function runDueRecurringBills(orgId: string, actorId: string | null = null, now = new Date()) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { timezone: true } });
  const today = billingDay(now, org.timezone);
  // Page template IDs, not all documents; attempt one selected occurrence per template per sweep.
  const results: PromiseSettledResult<GenerateResult>[] = [];
  let cursor: string | undefined;
  let requesterId: string | undefined;
  for (;;) {
    const templates = await prisma.recurringBill.findMany({
      where: { organizationId: orgId, status: 'ACTIVE', nextRunDate: { lte: today },
        ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, nextRunDate: true }, orderBy: { id: 'asc' }, take: 100,
    });
    if (!templates.length) break;
    requesterId ??= await resolveRequesterId(orgId, actorId, 'recurring bills');
    for (const t of templates) results.push({ status: 'fulfilled',
      value: await generateFromTemplate(orgId, t.id, requesterId, today, t.nextRunDate, actorId) });
    cursor = templates[templates.length - 1].id;
    if (templates.length < 100) break;
  }

  const generated: string[] = [];
  const errors: Array<{ templateId: string; error: string }> = [];

  for (const settled of results) {
    if (settled.status === 'fulfilled') {
      const r = settled.value;
      if (r.ok && 'skipped' in r) continue;
      if (r.ok) {
        generated.push(r.billNumber);
      } else {
        errors.push({ templateId: r.templateId, error: r.error });
      }
    } else {
      errors.push({ templateId: 'unknown', error: String(settled.reason) });
    }
  }

  return {
    generated: generated.length,
    billNumbers: generated,
    errors,
  };
}
