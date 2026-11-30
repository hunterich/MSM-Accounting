import { spawn } from 'node:child_process';
import { createReadStream, promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createEncryptedProbe, ENCRYPTED_SUFFIX, protectionConfig, uploadEncryptedDump } from './protection';

export type OffsiteTarget = 'S3' | 'LINUX_M8';
const maxTransferMs = 45 * 60_000;

export function linuxM8Config() {
  const host = process.env.BACKUP_M8_HOST?.trim();
  const user = process.env.BACKUP_M8_USER?.trim();
  const directory = process.env.BACKUP_M8_DIRECTORY?.trim();
  const keyFile = process.env.BACKUP_M8_IDENTITY_FILE?.trim();
  const knownHostsFile = process.env.BACKUP_M8_KNOWN_HOSTS_FILE?.trim();
  const port = Number(process.env.BACKUP_M8_PORT || 22);
  if (!host || !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host) || !user || !/^[a-z_][a-z0-9_-]*$/.test(user) ||
      !directory || !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(directory) ||
      !keyFile || !knownHostsFile || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, user, directory, keyFile, knownHostsFile, port };
}

export function availableOffsiteTargets(): { id: OffsiteTarget; label: string }[] {
  return [
    ...(protectionConfig()?.bucket ? [{ id: 'S3' as const, label: 'Offsite S3 storage' }] : []),
    ...(linuxM8Config() ? [{ id: 'LINUX_M8' as const, label: 'Linux M8 (SFTP)' }] : []),
  ];
}

// Explicit prior selections never silently fall back to a different provider.
export function resolveOffsiteTarget(selected: string | null): OffsiteTarget | null {
  if (selected === 'S3' || selected === 'LINUX_M8') return selected;
  return availableOffsiteTargets()[0]?.id ?? null;
}

function batchSftp(config: NonNullable<ReturnType<typeof linuxM8Config>>, commands: string, timeoutMs: number): Promise<void> {
  const child = spawn('sftp', [
    '-F', '/dev/null', '-b', '-', '-P', String(config.port), '-i', config.keyFile,
    '-oBatchMode=yes', '-oIdentitiesOnly=yes', '-oStrictHostKeyChecking=yes',
    '-oGlobalKnownHostsFile=/dev/null', '-oUserKnownHostsFile=' + config.knownHostsFile,
    '-oConnectTimeout=10', '-oServerAliveInterval=20', '-oServerAliveCountMax=3',
    '-oClearAllForwardings=yes', config.user + '@' + config.host,
  ], { stdio: ['pipe', 'ignore', 'ignore'], signal: AbortSignal.timeout(timeoutMs) });
  return new Promise((resolve, reject) => {
    // Never include key paths, login details or child output in app errors.
    const fail = () => reject(new Error('Linux M8 SFTP copy or verification failed. Check connectivity, host key and permissions.'));
    child.once('error', fail);
    child.once('close', code => code === 0 ? resolve() : fail());
    child.stdin.on('error', fail);
    child.stdin.end(commands);
  });
}

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function uploadToLinuxM8(file: string, probe = false): Promise<void> {
  const config = linuxM8Config();
  if (!config) throw new Error('Linux M8 SFTP is not configured.');
  const name = path.basename(file);
  if (!/^[a-zA-Z0-9_-]+\.dump\.cms$/.test(name)) throw new Error('Only encrypted archives can be sent to Linux M8.');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-m8-'));
  try {
    // Use safe absolute paths in SFTP batch; the temp dir and archive name are generated here.
    if (!/^\/[a-zA-Z0-9_./-]+$/.test(tmp)) throw new Error('Unsupported temporary directory for Linux M8 SFTP.');
    // Docker Desktop mounts may not preserve Unix modes. The staged key is
    // only the SFTP transport credential, never an archive decryption key.
    const keyFile = path.join(tmp, 'transport-key');
    try {
      await fs.writeFile(keyFile, await fs.readFile(config.keyFile), { mode: 0o600 });
    } catch {
      throw new Error('Linux M8 SFTP credential could not be read.');
    }
    const connection = { ...config, keyFile };
    const timeoutMs = probe ? 15_000 : maxTransferMs;
    const local = path.join(tmp, name);
    const readback = path.join(tmp, 'verified.cms');
    const final = config.directory + (probe ? '/probes/' : '/') + name;
    const incoming = final + '.partial';
    await fs.copyFile(file, local);
    await batchSftp(connection, `put ${local} ${incoming}\nget ${incoming} ${readback}\n`, timeoutMs);
    if (await sha256(local) !== await sha256(readback)) throw new Error('Linux M8 backup bytes did not match.');
    await batchSftp(connection, `rename ${incoming} ${final}\n`, timeoutMs);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

export async function uploadOffsite(target: OffsiteTarget, file: string, bytes: number, probe = false): Promise<void> {
  if (!file.endsWith(ENCRYPTED_SUFFIX) || bytes <= 0) throw new Error('Only nonempty encrypted backups can be sent offsite.');
  if (target === 'LINUX_M8') return uploadToLinuxM8(file, probe);
  const config = protectionConfig();
  if (!config?.bucket || !config.prefix) throw new Error('Offsite S3 is not configured.');
  await uploadEncryptedDump({ ...config, bucket: config.bucket, prefix: config.prefix + (probe ? '/probes' : '') }, file, bytes, probe ? 15_000 : undefined);
}

let testInProgress = false;
export async function testOffsiteTarget(target: OffsiteTarget): Promise<void> {
  const config = protectionConfig();
  if (!config || !availableOffsiteTargets().some(option => option.id === target)) {
    throw new Error('The public certificate and selected offsite destination must be configured on the server.');
  }
  if (testInProgress) throw new Error('A destination test is already running.');
  testInProgress = true;
  let dir: string | undefined;
  try {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-destination-test-'));
    const file = path.join(dir, `msm_probe_${randomUUID()}${ENCRYPTED_SUFFIX}`);
    await createEncryptedProbe(config, file);
    await uploadOffsite(target, file, (await fs.stat(file)).size, true);
  } finally {
    testInProgress = false;
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
}
