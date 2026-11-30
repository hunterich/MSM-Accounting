ALTER TABLE "BackupSettings" ADD COLUMN "offsiteTarget" TEXT;
ALTER TABLE "BackupSettings" ADD CONSTRAINT "BackupSettings_offsiteTarget_check"
  CHECK ("offsiteTarget" IS NULL OR "offsiteTarget" IN ('S3', 'LINUX_M8'));
