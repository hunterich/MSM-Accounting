import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { availableOffsiteTargets, linuxM8Config, resolveOffsiteTarget, uploadOffsite } from '../backup/offsite';

let dir: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (dir) await fs.rm(dir, { recursive: true, force: true });
  dir = undefined;
});
function config() {
  vi.stubEnv('BACKUP_M8_HOST', 'linux-m8');
  vi.stubEnv('BACKUP_M8_USER', 'backup_trial');
  vi.stubEnv('BACKUP_M8_PORT', '2222');
  vi.stubEnv('BACKUP_M8_DIRECTORY', '/incoming/accounting');
  vi.stubEnv('BACKUP_M8_IDENTITY_FILE', '/keys/client');
  vi.stubEnv('BACKUP_M8_KNOWN_HOSTS_FILE', '/keys/known_hosts');
  vi.stubEnv('BACKUP_OFFSITE_S3_URI', '');
}
it('keeps the configured choice and does not fall back if that provider disappears', () => {
  config();
  expect(linuxM8Config()?.port).toBe(2222);
  expect(availableOffsiteTargets()).toEqual([{ id: 'LINUX_M8', label: 'Linux M8 (SFTP)' }]);
  expect(resolveOffsiteTarget(null)).toBe('LINUX_M8');
  expect(resolveOffsiteTarget('S3')).toBe('S3');
  vi.stubEnv('BACKUP_M8_DIRECTORY', '/incoming/../outside');
  expect(linuxM8Config()).toBeNull();
});

it.skipIf(process.platform === 'win32')('pins the SSH host key, checks returned bytes and only then publishes the remote name', async () => {
  config();
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-sftp-test-'));
  const log = path.join(dir, 'commands');
  const received = path.join(dir, 'received');
  const file = path.join(dir, 'fixture.dump.cms');
  const identity = path.join(dir, 'synthetic-test-key');
  await fs.writeFile(identity, 'fake transport key');
  await fs.writeFile(file, 'synthetic ciphertext');
  await fs.writeFile(path.join(dir, 'sftp'), `#!/bin/sh
case " $* " in
  *" -oStrictHostKeyChecking=yes "*" -oUserKnownHostsFile=/keys/known_hosts "*) ;;
  *) exit 7 ;;
esac
while read -r command source destination; do
  printf '%s %s %s\\n' "$command" "$source" "$destination" >> "${log}"
  case "$command" in
    put) cp "$source" "${received}" ;;
    get) if [ "$MSM_TEST_CORRUPT" = 1 ]; then printf corrupt > "$destination"; else cp "${received}" "$destination"; fi ;;
    rename) : ;;
    *) exit 8 ;;
  esac
done
`, { mode: 0o700 });
  vi.stubEnv('PATH', dir + path.delimiter + process.env.PATH);
  vi.stubEnv('BACKUP_M8_IDENTITY_FILE', identity);
  vi.stubEnv('MSM_TEST_CORRUPT', '');
  await expect(uploadOffsite('LINUX_M8', file, 20, true)).resolves.toBeUndefined();
  expect(await fs.readFile(received, 'utf8')).toBe('synthetic ciphertext');
  expect(await fs.readFile(log, 'utf8')).toMatch(/rename \/incoming\/accounting\/probes\/fixture.dump.cms.partial \/incoming\/accounting\/probes\/fixture.dump.cms/);
  await fs.writeFile(log, '');
  vi.stubEnv('MSM_TEST_CORRUPT', '1');
  await expect(uploadOffsite('LINUX_M8', file, 20)).rejects.toThrow(/bytes did not match/);
  expect(await fs.readFile(log, 'utf8')).not.toMatch(/rename/);
  await expect(uploadOffsite('LINUX_M8', file.slice(0, -4), 20)).rejects.toThrow(/Only nonempty encrypted/);
});
