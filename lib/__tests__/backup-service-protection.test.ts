import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  settings: vi.fn(),
  record: vi.fn(),
  latest: vi.fn(),
  dump: vi.fn(),
  encryptedDump: vi.fn(),
  upload: vi.fn(),
  folderCopy: vi.fn(),
  prune: vi.fn(),
  signal: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    backupSettings: { upsert: f.settings },
    backupRecord: { create: f.record, findFirst: f.latest, findMany: vi.fn().mockResolvedValue([]) },
  },
}));
vi.mock('../backup/pg-tools', async (importOriginal) => ({
  ...await importOriginal<typeof import('../backup/pg-tools')>(),
  assertPgToolAvailable: vi.fn(),
  runPgDump: f.dump,
}));
vi.mock('../backup/protection', async (importOriginal) => ({
  ...await importOriginal<typeof import('../backup/protection')>(),
  createEncryptedDump: f.encryptedDump,
  uploadEncryptedDump: f.upload,
}));
vi.mock('../backup/destinations', () => ({ copyToFolder: f.folderCopy, pruneFolder: f.prune }));
vi.mock('../backup/monitoring', async (importOriginal) => ({
  ...await importOriginal<typeof import('../backup/monitoring')>(),
  signalBackupOutcome: f.signal,
}));

import { backupFreshness, createBackup } from '../backup/backup-service';

let dir: string;
beforeEach(async () => {
  vi.clearAllMocks();
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-protection-service-'));
  vi.stubEnv('BACKUP_DIR', dir);
  vi.stubEnv('BACKUP_REQUIRE_PROTECTION', 'true');
  vi.stubEnv('BACKUP_PUBLIC_CERT_FILE', '/offline-key/recipient.pem');
  vi.stubEnv('BACKUP_CERT_SHA256', 'A'.repeat(64));
  vi.stubEnv('BACKUP_OFFSITE_S3_URI', 's3://offsite-test/isolated');
  vi.stubEnv('DATABASE_URL', 'postgresql://fixture@localhost/isolated_test');
  f.settings.mockResolvedValue({ times: [], folderDestinations: [{ enabled: true, label: 'optional', path: dir }],
    retentionDailyCount: 30, retentionMonthlyCount: 12 });
  f.record.mockResolvedValue({ id: 'backup-test' });
  f.encryptedDump.mockImplementation((_config, opts: {outFile: string}) => fs.writeFile(opts.outFile, 'ciphertext test fixture'));
  f.folderCopy.mockResolvedValue({ label: 'optional', path: dir, status: 'OK' });
  f.upload.mockResolvedValue(undefined);
  f.signal.mockResolvedValue(undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

it('fails closed when the required offsite configuration is missing', async () => {
  vi.stubEnv('BACKUP_OFFSITE_S3_URI', '');
  await expect(createBackup({ type: 'AUTO' })).rejects.toThrow(/not configured/);
  expect(f.dump).not.toHaveBeenCalled();
  expect(f.encryptedDump).not.toHaveBeenCalled();
  expect(f.record).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }));
  expect(f.signal).toHaveBeenCalledWith(false, 'AUTO');
});

it('never calls a successful local copy a success if offsite fails', async () => {
  f.upload.mockRejectedValue(new Error('Offsite unavailable'));
  const result = await createBackup({ type: 'AUTO' });
  expect(result.status).toBe('FAILED');
  expect(f.dump).not.toHaveBeenCalled();
  expect(f.folderCopy.mock.calls[0]![0]).toMatch(/\.dump\.cms$/);
  expect(f.signal).toHaveBeenCalledWith(false, 'AUTO');
  expect(f.prune).not.toHaveBeenCalled();
  expect(await fs.readFile(path.join(dir, result.fileName), 'utf8')).toBe('ciphertext test fixture');
});

it('pings scheduled success only after a verified offsite copy and ages only protected production records', async () => {
  await expect(createBackup({ type: 'AUTO' })).resolves.toMatchObject({ status: 'SUCCESS' });
  expect(f.signal).toHaveBeenCalledWith(true);
  const now = new Date();
  f.latest.mockResolvedValue({ createdAt: now });
  expect(await backupFreshness()).toEqual({ lastSuccess: now, stale: false });
  expect(f.latest.mock.calls[0]![0].where).toMatchObject({ status: 'SUCCESS', fileName: { endsWith: '.dump.cms' } });
});
