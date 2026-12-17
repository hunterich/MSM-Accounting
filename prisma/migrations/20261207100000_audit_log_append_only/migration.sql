-- Issue #237 item 1: the audit trail is append-only at the database level.
--
-- The app can INSERT audit rows but can never rewrite or remove one, whatever
-- code path runs. Two changes are still allowed, because the foreign keys need
-- them and neither hides who did what to a surviving organisation:
--
--   * DELETE when the row's organisation is already gone: the
--     Organization -> AuditLog ON DELETE CASCADE removes a deleted
--     organisation's whole trail. The cascade runs after the Organization row
--     is deleted, so the organisation no longer exists when this check runs.
--   * UPDATE that only clears "actorId" when that user is already gone: the
--     User -> AuditLog ON DELETE SET NULL. Every other column must stay as it
--     was.
--
-- TRUNCATE and DROP (pg_restore --clean) are table-owner operations, not app
-- writes, and are not blocked here.

CREATE OR REPLACE FUNCTION "audit_log_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM "Organization" WHERE "id" = OLD."organizationId") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'AuditLog is append-only: rows cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- UPDATE
  IF NEW."actorId" IS NULL
     AND OLD."actorId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "User" WHERE "id" = OLD."actorId")
     AND NEW."id" = OLD."id"
     AND NEW."organizationId" = OLD."organizationId"
     AND NEW."entityType" = OLD."entityType"
     AND NEW."entityId" = OLD."entityId"
     AND NEW."action" = OLD."action"
     AND NEW."payload" IS NOT DISTINCT FROM OLD."payload"
     AND NEW."createdAt" = OLD."createdAt" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'AuditLog is append-only: rows cannot be changed'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

DROP TRIGGER IF EXISTS "AuditLog_append_only" ON "AuditLog";
CREATE TRIGGER "AuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
