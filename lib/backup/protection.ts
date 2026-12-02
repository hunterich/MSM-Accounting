import { execFile as execFileCb, spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { buildPgDumpArgs, pgEnvFromUrl } from './pg-tools';

const execFile = promisify(execFileCb);
const toolOptions = { timeout: 30_000, maxBuffer: 256 * 1024 };
const backupTimeoutMs = 45 * 60_000;
export const ENCRYPTED_SUFFIX = '.dump.cms';

export function protectedBackupsRequired(): boolean {
  const setting = process.env.BACKUP_REQUIRE_PROTECTION;
  return setting === 'true' || (process.env.NODE_ENV === 'production' && setting !== 'false');
}

export function protectionConfig() {
  const publicCertFile = process.env.BACKUP_PUBLIC_CERT_FILE?.trim();
  const fingerprint = process.env.BACKUP_CERT_SHA256?.trim().replace(/:/g, '').toUpperCase();
  const target = /^s3:\/\/([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\/([a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)\/?$/
    .exec(process.env.BACKUP_OFFSITE_S3_URI?.trim() ?? '');
  if (!publicCertFile || !fingerprint || !/^[A-F0-9]{64}$/.test(fingerprint)) return null;
  return { publicCertFile, fingerprint, bucket: target?.[1], prefix: target?.[2] };
}

type Config = NonNullable<ReturnType<typeof protectionConfig>>;

function waitForChild(child: ReturnType<typeof spawn>, failure: string): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('error', () => reject(new Error(failure)));
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(failure)));
  });
}

/** No plaintext dump file. Only a ciphertext temporary file is exposed to disk. */
type Recipient = Pick<Config, 'publicCertFile' | 'fingerprint'>;

export async function createEncryptedDump(
  config: Recipient, args: { toolPath: string; databaseUrl: string; outFile: string },
): Promise<void> {
  await encryptStream(config, args.outFile, args.toolPath,
    buildPgDumpArgs(args.databaseUrl), pgEnvFromUrl(args.databaseUrl));
}

export async function createEncryptedProbe(config: Recipient, outFile: string): Promise<void> {
  await encryptStream(config, outFile, process.execPath,
    ['-e', 'process.stdout.write("MSM Accounting synthetic backup destination check\\n")'], { NODE_ENV: process.env.NODE_ENV });
}

async function encryptStream(config: Recipient, outFile: string, command: string, commandArgs: string[], env: NodeJS.ProcessEnv): Promise<void> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-backup-recipient-'));
  const certPath = path.join(home, 'recipient.pem');
  const tmp = outFile + '.partial';
  try {
    try {
      const pem = (await fs.readFile(config.publicCertFile, 'utf8')).trim();
      // Accept exactly one public certificate, never a bundled private key.
      if (!/^-----BEGIN CERTIFICATE-----[\r\nA-Za-z0-9+/=]+-----END CERTIFICATE-----$/.test(pem)) throw new Error('Invalid certificate PEM');
      const cert = new X509Certificate(pem);
      if (cert.fingerprint256.replace(/:/g, '') !== config.fingerprint ||
          cert.publicKey.asymmetricKeyType !== 'rsa' ||
          (cert.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 3072) throw new Error('Unexpected recipient certificate');
      await fs.writeFile(certPath, cert.toString(), { mode: 0o600 });
    } catch {
      throw new Error('Backup encryption public certificate could not be verified. Check the configured certificate and SHA-256 fingerprint.');
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), backupTimeoutMs);
    try {
      const dump = spawn(command, commandArgs, {
        stdio: ['ignore', 'pipe', 'ignore'], env, signal: ctrl.signal,
      });
      const encrypt = spawn('openssl', ['cms', '-encrypt', '-binary', '-stream', '-aes-256-gcm',
        '-outform', 'DER', '-out', tmp, '-recip', certPath,
        '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256',
        '-keyopt', 'rsa_mgf1_md:sha256'], { stdio: ['pipe', 'ignore', 'ignore'], signal: ctrl.signal });
      const tasks = [
        waitForChild(dump, 'PostgreSQL dump did not complete.'),
        waitForChild(encrypt, 'Backup encryption did not complete.'),
        pipeline(dump.stdout!, encrypt.stdin!).catch(() => { throw new Error('Backup encryption stream did not complete.'); }),
      ];
      try {
        await Promise.all(tasks);
      } catch (e) {
        ctrl.abort();
        await Promise.allSettled(tasks);
        throw e;
      }
      const stat = await fs.stat(tmp);
      if (!stat.size) throw new Error('Backup encryption produced an empty file.');
      await fs.chmod(tmp, 0o600);
      await fs.rename(tmp, outFile);
    } finally {
      clearTimeout(timer);
    }
  } finally {
    await Promise.all([fs.rm(tmp, { force: true }), fs.rm(home, { recursive: true, force: true })]);
  }
}

/** An upload is successful only after the remote service confirms the object length. */
export async function uploadEncryptedDump(config: Pick<Config, 'publicCertFile' | 'fingerprint'> & { bucket: string; prefix: string }, file: string, bytes: number, timeoutMs = backupTimeoutMs): Promise<void> {
  if (!file.endsWith(ENCRYPTED_SUFFIX) || bytes <= 0) throw new Error('Only nonempty encrypted backups can be sent offsite.');
  const key = `${config.prefix}/${path.basename(file)}`;
  const env = { ...process.env, AWS_PAGER: '', AWS_RETRY_MODE: 'standard', AWS_MAX_ATTEMPTS: '3' };
  const options = { ...toolOptions, env };
  try {
    await execFile('aws', ['s3', 'cp', file, `s3://${config.bucket}/${key}`, '--only-show-errors',
      '--cli-connect-timeout', '10', '--cli-read-timeout', '60'], { ...options, timeout: timeoutMs });
    const { stdout } = await execFile('aws', ['s3api', 'head-object', '--bucket', config.bucket, '--key', key,
      '--query', 'ContentLength', '--output', 'text'], { ...options, timeout: Math.min(timeoutMs, toolOptions.timeout) });
    if (Number(stdout.trim()) !== bytes) throw new Error('Unexpected remote size');
  } catch {
    throw new Error('Encrypted offsite upload or verification failed. Check storage credentials, bucket, and connectivity.');
  }
}
