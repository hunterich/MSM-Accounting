import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { DestinationResult, FolderDestinationConfig } from './types';
import { selectBackupsToPrune, type BackupFileMeta } from './retention';

const DUMP_RE = /^msm_accounting_.*\.dump(?:\.cms)?$/;

export async function copyToFolder(
  srcFile: string,
  dest: FolderDestinationConfig,
): Promise<DestinationResult> {
  try {
    const parent = path.dirname(dest.path);
    try {
      await fs.access(parent);
    } catch {
      return { label: dest.label, path: dest.path, status: 'SKIPPED', error: 'Folder not available' };
    }
    await fs.mkdir(dest.path, { recursive: true });
    const target = path.join(dest.path, path.basename(srcFile));
    // Copy to a sibling first so sync software never sees a partial finished archive.
    const tmp = target + '.' + randomUUID() + '.partial';
    try {
      await fs.copyFile(srcFile, tmp);
      await fs.rename(tmp, target);
    } finally {
      await fs.rm(tmp, { force: true });
    }
    return { label: dest.label, path: dest.path, status: 'OK' };
  } catch (e) {
    return { label: dest.label, path: dest.path, status: 'FAILED', error: e instanceof Error ? e.message : String(e) };
  }
}

export async function listDumpFiles(dir: string, encryptedOnly = false): Promise<BackupFileMeta[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const metas: BackupFileMeta[] = [];
  for (const name of names) {
    if (!DUMP_RE.test(name) || (encryptedOnly && !name.endsWith('.dump.cms'))) continue;
    const stat = await fs.stat(path.join(dir, name));
    if (!stat.isFile()) continue;
    metas.push({ fileName: name, createdAt: stat.mtime });
  }
  return metas;
}

export async function pruneFolder(
  dir: string,
  policy: { dailyCount: number; monthlyCount: number },
  encryptedOnly = false,
): Promise<void> {
  const files = await listDumpFiles(dir, encryptedOnly);
  const toPrune = selectBackupsToPrune(files, policy);
  for (const file of toPrune) {
    await fs.rm(path.join(dir, file.fileName), { force: true });
  }
}
