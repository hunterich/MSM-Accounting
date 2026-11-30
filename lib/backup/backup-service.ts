import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { prisma } from '@/lib/prisma';
import type { BackupSettingsShape, DestinationResult } from './types';
import { resolvePgToolPath, assertPgToolAvailable, runPgDump, runPgRestore, scrubSecrets } from './pg-tools';
import { copyToFolder, pruneFolder } from './destinations';
import { aggregateDestinationStatus } from './retention';

import { createEncryptedDump, ENCRYPTED_SUFFIX, protectedBackupsRequired, protectionConfig } from './protection';
import { availableOffsiteTargets, resolveOffsiteTarget, uploadOffsite } from './offsite';
import { isBackupStale, signalBackupOutcome } from './monitoring';

const SINGLETON_ID = 'singleton';

export function defaultCanonicalDir(): string {
  return process.env.BACKUP_DIR || path.join(process.cwd(), 'data', 'backups');
}

export async function getSettings(): Promise<BackupSettingsShape & { canonicalDirResolved: string }> {
  const row = await prisma.backupSettings.upsert({
    where: { id: SINGLETON_ID },
    update: {},
    create: { id: SINGLETON_ID },
  });
  return {
    offsiteTarget: row.offsiteTarget === 'S3' || row.offsiteTarget === 'LINUX_M8' ? row.offsiteTarget : null,
    enabled: row.enabled,
    frequency: row.frequency,
    times: row.times as string[],
    retentionDailyCount: row.retentionDailyCount,
    retentionMonthlyCount: row.retentionMonthlyCount,
    canonicalDir: row.canonicalDir,
    folderDestinations: (row.folderDestinations as BackupSettingsShape['folderDestinations']) ?? [],
    downloadEnabled: row.downloadEnabled,
    pgToolsPathOverride: row.pgToolsPathOverride,
    canonicalDirResolved: protectedBackupsRequired() ? defaultCanonicalDir() : row.canonicalDir || defaultCanonicalDir(),
  };
}

export async function updateSettings(input: Partial<BackupSettingsShape>): Promise<void> {
  await prisma.backupSettings.upsert({
    where: { id: SINGLETON_ID },
    update: { ...input } as never,
    create: { id: SINGLETON_ID, ...input } as never,
  });
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

let backupInProgress = false;

export type CreateBackupResult = { recordId: string; fileName: string; status: string };

export async function createBackup(opts: {
  type: 'AUTO' | 'MANUAL' | 'PRE_RESTORE_SAFETY';
  triggeredByUserId?: string | null;
}): Promise<CreateBackupResult> {
  if (backupInProgress) throw new Error('A backup is already running. Please try again shortly.');
  backupInProgress = true;
  const started = Date.now();
  try {
    const settings = await getSettings();
    const canonicalDir = settings.canonicalDirResolved;
    await fs.mkdir(canonicalDir, { recursive: true });

    const requiresProtection = protectedBackupsRequired();
    const config = protectionConfig();
    const target = resolveOffsiteTarget(settings.offsiteTarget);
    if ((requiresProtection || config) &&
        (!config || !target || !availableOffsiteTargets().some(option => option.id === target))) {
      throw new Error('Protected backup is not configured. Set the public certificate and select an available offsite destination.');
    }
    const fileName = `msm_accounting_${stamp(new Date())}_${randomUUID()}${config ? ENCRYPTED_SUFFIX : '.dump'}`;
    const canonicalFile = path.join(canonicalDir, fileName);

    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error('DATABASE_URL is not set on the server.');

    const dumpTool = resolvePgToolPath('pg_dump', { override: settings.pgToolsPathOverride });
    await assertPgToolAvailable(dumpTool);

    if (config) {
      await createEncryptedDump(config, { toolPath: dumpTool, databaseUrl, outFile: canonicalFile });
    } else {
      await runPgDump({ toolPath: dumpTool, databaseUrl, outFile: canonicalFile });
    }

    const results: DestinationResult[] = [];
    const sizeBytes = (await fs.stat(canonicalFile)).size;
    if (config && target) {
      const offsite = { label: target === 'LINUX_M8' ? 'Linux M8 (encrypted)' : 'Offsite S3 (encrypted)', path: target };
      try {
        await uploadOffsite(target, canonicalFile, sizeBytes);
        results.push({ ...offsite, status: 'OK' });
      } catch (e) {
        results.push({ ...offsite, status: 'FAILED', error: (e as Error).message });
      }
    }
    for (const dest of settings.folderDestinations.filter((d) => d.enabled)) {
      results.push(await copyToFolder(canonicalFile, dest));
    }

    // A good optional folder copy cannot compensate for a failed required offsite copy.
    const status = config && results[0]?.status !== 'OK' ? 'FAILED' : aggregateDestinationStatus(results);

    const record = await prisma.backupRecord.create({
      data: {
        type: opts.type,
        fileName,
        sizeBytes,
        status,
        destinations: results as never,
        durationMs: Date.now() - started,
        triggeredByUserId: opts.triggeredByUserId ?? null,
      },
      select: { id: true },
    });

    const policy = { dailyCount: settings.retentionDailyCount, monthlyCount: settings.retentionMonthlyCount };
    if (status !== 'SUCCESS') {
      await signalBackupOutcome(false, opts.type);
    } else {
      if (opts.type === 'AUTO' && config) await signalBackupOutcome(true);
      // Never prune the last recoverable local copies during an offsite outage.
      // Encrypted-era retention does not silently delete old plaintext archives.
      await Promise.all([
        pruneFolder(canonicalDir, policy, !!config),
        ...settings.folderDestinations.filter((d) => d.enabled).map((d) => pruneFolder(d.path, policy, !!config)),
        pruneOldRecords(),
      ]).catch(() => console.error('[backup] backup completed but retention cleanup failed'));
    }

    return { recordId: record.id, fileName, status };
  } catch (e) {
    const message = scrubSecrets(e instanceof Error ? e.message : String(e));
    await Promise.all([signalBackupOutcome(false, opts.type), prisma.backupRecord.create({
      data: {
        type: opts.type,
        fileName: '(failed)',
        sizeBytes: 0,
        status: 'FAILED',
        destinations: [] as never,
        durationMs: Date.now() - started,
        triggeredByUserId: opts.triggeredByUserId ?? null,
        error: message,
      },
    }).catch(() => console.error('[backup] could not record failed backup'))]);
    throw new Error(message);
  } finally {
    backupInProgress = false;
  }
}

async function pruneOldRecords(): Promise<void> {
  const old = await prisma.backupRecord.findMany({
    orderBy: { createdAt: 'desc' },
    skip: 400,
    select: { id: true },
  });
  if (old.length) {
    await prisma.backupRecord.deleteMany({ where: { id: { in: old.map((r) => r.id) } } });
  }
}

export async function backupFreshness() {
  const latest = await prisma.backupRecord.findFirst({
    where: {
      status: 'SUCCESS',
      type: { in: ['AUTO', 'MANUAL'] },
      ...(protectedBackupsRequired() || protectionConfig() ? { fileName: { endsWith: ENCRYPTED_SUFFIX } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const lastSuccess = latest?.createdAt ?? null;
  return { lastSuccess, stale: isBackupStale(lastSuccess) };
}

export async function listBackups(page = 1, limit = 20) {
  const [data, total] = await Promise.all([
    prisma.backupRecord.findMany({
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.backupRecord.count(),
  ]);
  return { data, total, page, limit };
}

export async function restoreBackup(opts: {
  recordId: string;
  triggeredByUserId?: string | null;
}): Promise<{ safetyBackupId: string; restoredFile: string }> {
  const record = await prisma.backupRecord.findUnique({ where: { id: opts.recordId } });
  if (protectedBackupsRequired() || protectionConfig() || record?.fileName.endsWith(ENCRYPTED_SUFFIX)) {
    throw new Error('Protected backups must be restored offline using the recovery runbook.');
  }
  if (!record || record.fileName === '(failed)') throw new Error('Backup not found');

  const settings = await getSettings();
  const filePath = path.join(settings.canonicalDirResolved, record.fileName);
  await fs.access(filePath); // throws if missing

  // 1) Safety backup BEFORE we touch the live DB.
  const safety = await createBackup({ type: 'PRE_RESTORE_SAFETY', triggeredByUserId: opts.triggeredByUserId });

  if (safety.status === 'FAILED') throw new Error('Safety backup did not complete. Restore stopped.');

  // 2) Restore.
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set on the server.');
  const restoreTool = resolvePgToolPath('pg_restore', { override: settings.pgToolsPathOverride });
  await assertPgToolAvailable(restoreTool);
  await runPgRestore({ toolPath: restoreTool, databaseUrl, inFile: filePath });

  return { safetyBackupId: safety.recordId, restoredFile: record.fileName };
}
