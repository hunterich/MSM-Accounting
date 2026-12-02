import { NextRequest } from 'next/server';
import { z } from 'zod';
import { err, ok } from '@/lib/api-utils';
import { withPlatformAdmin } from '@/lib/authz';
import { corsPreflightResponse } from '@/lib/cors';
import { testOffsiteTarget } from '@/lib/backup/offsite';

export const runtime = 'nodejs';

export function OPTIONS() {
  return corsPreflightResponse();
}

export const POST = withPlatformAdmin(async function POST(req: NextRequest) {
  const body = z.object({ target: z.enum(['S3', 'LINUX_M8']) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return err('Choose an available offsite destination.', 400);
  try {
    await testOffsiteTarget(body.data.target);
    return ok({ verified: true });
  } catch (e) {
    return err(e instanceof Error ? e.message : 'Destination test failed.', 422);
  }
});
