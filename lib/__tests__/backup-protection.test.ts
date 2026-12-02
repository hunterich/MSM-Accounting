import { execFile as execFileCb, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEncryptedDump, protectionConfig, uploadEncryptedDump } from '../backup/protection';
import { checkBackupDisk, diskIsLow, isBackupStale, signalBackupOutcome } from '../backup/monitoring';

const execFile = promisify(execFileCb);
const synthetic = 'PGDMP: synthetic financial fixture only';
const old = new Date('2026-11-20T00:00:00Z');
let dir: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (dir) await fs.rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('protected backups', () => {
  it('requires a full fingerprint and an explicit private-bucket prefix', () => {
    vi.stubEnv('BACKUP_PUBLIC_CERT_FILE', '/key/pub.asc');
    vi.stubEnv('BACKUP_CERT_SHA256', 'a'.repeat(64));
    vi.stubEnv('BACKUP_OFFSITE_S3_URI', 's3://my-bucket');
    expect(protectionConfig()?.bucket).toBeUndefined();
    vi.stubEnv('BACKUP_OFFSITE_S3_URI', 's3://my-bucket/deployment/accounting/');
    expect(protectionConfig()).toEqual({ publicCertFile: '/key/pub.asc', fingerprint: 'A'.repeat(64), bucket: 'my-bucket', prefix: 'deployment/accounting' });
    vi.stubEnv('BACKUP_OFFSITE_S3_URI', 's3://my-bucket/deployment/../escape');
    expect(protectionConfig()?.bucket).toBeUndefined();
  });

  it.skipIf(process.platform === 'win32' || spawnSync('openssl', ['version']).status !== 0)(
    'streams into real OpenSSL, decrypts with a separate key, rejects private key material and leaves no artifact on dump failure', async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-backup-test-'));
      const publicCertFile = path.join(dir, 'public.pem');
      const privateKeyFile = path.join(dir, 'recovery-only.pem');
      await execFile('openssl', ['req', '-x509', '-newkey', 'rsa:3072', '-nodes', '-days', '1',
        '-subj', '/CN=Backup Fixture', '-keyout', privateKeyFile, '-out', publicCertFile]);
      const { stdout } = await execFile('openssl', ['x509', '-in', publicCertFile, '-noout', '-sha256', '-fingerprint']);
      const fingerprint = stdout.trim().split('=')[1]!.replace(/:/g, '');
      const toolPath = path.join(dir, 'fake-pg-dump');
      await fs.writeFile(toolPath, `#!/bin/sh\nfor arg do [ "$arg" != --file ] || exit 8; done\nprintf '%s' '${synthetic}'\n`, { mode: 0o700 });
      const databaseUrl = 'postgresql://backup:synthetic@localhost/test';
      const outFile = path.join(dir, 'archive.dump.cms');
      await createEncryptedDump({ publicCertFile, fingerprint }, { toolPath, databaseUrl, outFile });
      expect((await fs.readFile(outFile)).includes(Buffer.from(synthetic))).toBe(false);
      expect((await fs.stat(outFile)).mode & 0o777).toBe(0o600);
      const decrypt = (file: string) => execFile('openssl', ['cms', '-decrypt', '-binary', '-inform', 'DER',
        '-in', file, '-recip', publicCertFile, '-inkey', privateKeyFile]);
      expect((await decrypt(outFile)).stdout).toBe(synthetic);
      const tampered = path.join(dir, 'tampered.dump.cms');
      const encrypted = await fs.readFile(outFile);
      encrypted[encrypted.length - 4] ^= 1;
      await fs.writeFile(tampered, encrypted);
      await expect(decrypt(tampered)).rejects.toThrow();

      const failedFile = path.join(dir, 'failed.dump.cms');
      await expect(createEncryptedDump({ publicCertFile, fingerprint: 'A'.repeat(64) },
        { toolPath, databaseUrl, outFile: failedFile })).rejects.toThrow(/could not be verified/);
      await expect(createEncryptedDump({ publicCertFile: privateKeyFile, fingerprint },
        { toolPath, databaseUrl, outFile: failedFile })).rejects.toThrow(/could not be verified/);
      await fs.writeFile(toolPath, `#!/bin/sh\nfor arg do [ "$arg" != --file ] || exit 8; done\nprintf '%s' '${synthetic}'\nexit 7\n`, { mode: 0o700 });
      await expect(createEncryptedDump({ publicCertFile, fingerprint }, { toolPath, databaseUrl, outFile: failedFile })).rejects.toThrow();
      expect((await fs.readdir(dir)).filter((name) => /failed|partial/.test(name))).toEqual([]);
    }, 20_000);

  it.skipIf(process.platform === 'win32')('requires ciphertext and matching size at the remote destination', async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-offsite-test-'));
    const local = path.join(dir, 'example.dump.cms');
    await fs.writeFile(local, 'synthetic ciphertext fixture');
    const bytes = (await fs.stat(local)).size;
    const aws = path.join(dir, 'aws');
    const config = { publicCertFile: 'unused', fingerprint: 'unused', bucket: 'company-bucket', prefix: 'accounting/prod' };
    await fs.writeFile(aws, `#!/bin/sh
case "$1/$2" in
  s3/cp) [ "$4" = "s3://company-bucket/accounting/prod/example.dump.cms" ] && [ -f "$3" ];;
  s3api/head-object) printf '%s\\n' '${bytes}';;
  *) exit 4;;
esac
`, { mode: 0o700 });
    vi.stubEnv('PATH', dir + path.delimiter + process.env.PATH);
    await expect(uploadEncryptedDump(config, local, bytes)).resolves.toBeUndefined();
    await expect(uploadEncryptedDump(config, local, bytes + 1)).rejects.toThrow(/verification failed/);
    await expect(uploadEncryptedDump(config, local.slice(0, -4), bytes)).rejects.toThrow(/Only nonempty encrypted/);
  });
});

describe('backup monitoring', () => {
  it('warns at 24 hours and when no successful backup exists', () => {
    const day = 24 * 3600_000;
    expect(isBackupStale(null, old.getTime())).toBe(true);
    expect(isBackupStale(old, old.getTime() + day - 1)).toBe(false);
    expect(isBackupStale(old, old.getTime() + day)).toBe(true);
  });
  it('signals independent success/failure and sends only generic data to email', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('BACKUP_HEARTBEAT_URL', 'https://monitor.example/backup');
    vi.stubEnv('BACKUP_DISK_HEARTBEAT_URL', 'https://monitor.example/disk');
    vi.stubEnv('BACKUP_ALERT_EMAIL', 'op@example.invalid');
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    await signalBackupOutcome(true);
    await signalBackupOutcome(false, 'AUTO');
    await checkBackupDisk('/no-such-local-backup-mount-msm-250');
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      'https://monitor.example/backup', 'https://monitor.example/backup/fail',
      'https://api.resend.com/emails', 'https://monitor.example/disk/fail',
    ]);
    expect(String(fetch.mock.calls[2]![1].body)).not.toContain('test-key');
    expect(diskIsLow(100, 14, 1024 ** 3)).toBe(true);
    expect(diskIsLow(10, 4, 1024 ** 3)).toBe(true);
    expect(diskIsLow(100, 20, 1024 ** 3)).toBe(false);
  });
});
