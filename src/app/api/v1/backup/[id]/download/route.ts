import { NextRequest, NextResponse } from 'next/server';
import { promises as fs } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import { err } from '@/lib/api-utils';
import { withPlatformAdmin } from '@/lib/authz';
import { corsPreflightResponse, withCors } from '@/lib/cors';
import { prisma } from '@/lib/prisma';
import { ENCRYPTED_SUFFIX, protectedBackupsRequired, protectionConfig } from '@/lib/backup/protection';
import { getSettings } from '@/lib/backup/backup-service';

export const runtime = 'nodejs';

export function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPlatformAdmin(
  async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) {
  const { id } = await params;
  const record = await prisma.backupRecord.findUnique({ where: { id } });
  if (!record || !/^msm_accounting_[0-9a-z_-]+\.dump(?:\.cms)?$/i.test(record.fileName)) return err('Backup file not found', 404);

  const settings = await getSettings();
  if (!settings.downloadEnabled) return err('Backup download is disabled', 403);
  if ((protectedBackupsRequired() || protectionConfig()) && !record.fileName.endsWith(ENCRYPTED_SUFFIX)) {
    return err('Legacy plaintext backup downloads are disabled. Follow the recovery runbook.', 403);
  }
  const filePath = path.join(settings.canonicalDirResolved, record.fileName);
  let handle;
  try {
    handle = await fs.open(filePath, 'r');
  } catch {
    return err('Backup file is no longer on disk', 410);
  }
  const file = Readable.toWeb(handle.createReadStream()) as ReadableStream<Uint8Array>;
  return withCors(new NextResponse(file, {
    status: 200,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${record.fileName}"`,
      'x-filename': record.fileName,
    },
  }));
});
