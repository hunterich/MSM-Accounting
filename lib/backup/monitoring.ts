import { promises as fs } from 'node:fs';

export const BACKUP_MAX_AGE_MS = 24 * 60 * 60_000;
const HTTP_TIMEOUT_MS = 8_000;

export function isBackupStale(lastSuccess: Date | null, now = Date.now()): boolean {
  return !lastSuccess || now - lastSuccess.getTime() >= BACKUP_MAX_AGE_MS;
}

function monitorUrl(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url : null;
  } catch {
    return null;
  }
}

export function backupMonitoringConfigured(): boolean {
  return !!monitorUrl(process.env.BACKUP_HEARTBEAT_URL);
}

async function ping(value: string | undefined, failed: boolean): Promise<void> {
  const url = monitorUrl(value);
  if (!url) return;
  if (failed) url.pathname = url.pathname.replace(/\/$/, '') + '/fail';
  const res = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  if (!res.ok) throw new Error('Monitoring endpoint rejected the signal');
}

/** The independent service alerts even when this server cannot send a failure signal. */
export async function signalBackupOutcome(success: boolean, type?: string): Promise<void> {
  const signals = [ping(process.env.BACKUP_HEARTBEAT_URL, !success)];
  const to = process.env.BACKUP_ALERT_EMAIL?.trim();
  const apiKey = process.env.RESEND_API_KEY;
  if (!success && to && apiKey) {
    signals.push((async () => {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM_ADDRESS || 'noreply@msm-accounting.app',
          to: [to],
          subject: 'MSM Accounting backup needs attention',
          text: `The ${type || 'scheduled'} backup did not fully complete. Check Backup & Restore and the server logs. No database data is included in this alert.`,
        }),
      });
      if (!res.ok) throw new Error('Backup alert provider rejected the request');
    })());
  }
  const outcomes = await Promise.allSettled(signals);
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') console.error('[backup] could not deliver a monitoring signal');
  }
}

export function diskIsLow(blocks: number, availableBlocks: number, blockSize: number): boolean {
  return blocks <= 0 || availableBlocks / blocks < 0.15 || availableBlocks * blockSize < 5 * 1024 ** 3;
}

export async function checkBackupDisk(dir: string): Promise<void> {
  const url = process.env.BACKUP_DISK_HEARTBEAT_URL;
  if (!monitorUrl(url)) return;
  let failed = true;
  try {
    const stat = await fs.statfs(dir);
    failed = diskIsLow(stat.blocks, stat.bavail, stat.bsize);
  } catch {
    // An inaccessible mount is itself a failure signal.
  }
  await ping(url, failed).catch(() => console.error('[backup] could not deliver disk monitoring signal'));
}
