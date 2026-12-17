-- Follow-up to 20261207100000_audit_log_append_only (issue #237).
--
-- AuditLog's foreign keys were ON UPDATE CASCADE, so changing an Organization
-- or User id tried to rewrite the audit rows, which the append-only trigger
-- refuses with a misleading "rows cannot be changed" error. Make the limit
-- explicit instead: an id that has audit rows cannot be changed, and Postgres
-- says so with a foreign-key violation. Ids are generated cuids that the app
-- never changes, so nothing in normal use is affected. The delete behaviour
-- (CASCADE for organisations, SET NULL for users) is unchanged.

-- DropForeignKey
ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_organizationId_fkey";

-- DropForeignKey
ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_actorId_fkey";

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE RESTRICT;
