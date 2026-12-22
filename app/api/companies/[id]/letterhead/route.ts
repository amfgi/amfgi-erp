import { NextResponse } from 'next/server';

import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { errorResponse } from '@/lib/utils/apiResponse';
import { readCompanyLetterhead } from '@/lib/utils/companyLetterhead';
import { downloadDriveFile } from '@/lib/utils/googleDrive';

/** Streams the company letterhead from Google Drive, for the sheet, print, and the PDF download. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  const { id } = await params;
  if (!session.user.isSuperAdmin && id !== session.user.activeCompanyId) {
    return errorResponse('Forbidden', 403);
  }

  const company = await prisma.company.findUnique({
    where: { id },
    select: { operationalSettings: true },
  });
  const letterhead = readCompanyLetterhead(company?.operationalSettings);
  if (!letterhead) return errorResponse('Letterhead not found', 404);

  try {
    const body = new Uint8Array(await downloadDriveFile(id, letterhead.driveFileId));
    const isCurrent = new URL(req.url).searchParams.get('v') === letterhead.driveFileId;
    return new NextResponse(body, {
      headers: {
        'Content-Type': letterhead.mimeType,
        'Content-Length': String(body.byteLength),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': isCurrent ? 'private, max-age=31536000, immutable' : 'private, no-store',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not load the letterhead';
    return errorResponse(message, 502);
  }
}
