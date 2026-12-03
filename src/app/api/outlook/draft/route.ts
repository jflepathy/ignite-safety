import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { z } from 'zod';
import { createDraft, OutlookNotConnected, outlookConfigured } from '@/lib/outlook';
import { estimateEmail, invoiceEmail } from '@/lib/document-email';

/**
 * Put an invoice / quote email (PDF attached) into my Outlook Drafts and
 * return the link that opens it. Nothing is sent: the user reviews and
 * presses Send in Outlook.
 */
export async function POST(req: NextRequest) {
  const { session, error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const parsed = z.object({ type: z.enum(['invoice', 'estimate']), id: z.string().min(1) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'bad request' }, { status: 400 });
  if (!outlookConfigured()) return NextResponse.json({ error: 'Outlook is not set up on the server yet.', code: 'NOT_CONFIGURED' }, { status: 503 });

  const { type, id } = parsed.data;
  let email;
  try {
    email = type === 'invoice' ? await invoiceEmail(id, req.nextUrl.origin) : await estimateEmail(id, req.nextUrl.origin);
  } catch (e: any) {
    return NextResponse.json({ error: `Could not build the PDF: ${e?.message ?? e}` }, { status: 500 });
  }
  if (!email) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    const draft = await createDraft(session!.user.id, {
      to: email.to ? email.to.split(/[;,\s]+/).filter((x) => x.includes('@')) : [],
      subject: email.subject,
      html: email.html,
      attachments: [{ name: email.fileName, contentType: 'application/pdf', base64: email.pdfBase64 }],
    });
    await prisma.auditLog
      .create({
        data: {
          userId: session!.user.id,
          action: type === 'invoice' ? 'INVOICE_OUTLOOK_DRAFT' : 'ESTIMATE_OUTLOOK_DRAFT',
          entityType: type === 'invoice' ? 'Invoice' : 'Estimate',
          entityId: id,
          metadata: { number: email.number, to: email.to },
        },
      })
      .catch(() => null);
    return NextResponse.json({ webLink: draft.webLink, to: email.to });
  } catch (e: any) {
    if (e instanceof OutlookNotConnected) return NextResponse.json({ error: e.message, code: 'NOT_CONNECTED' }, { status: 409 });
    return NextResponse.json({ error: e?.message ?? 'Outlook error' }, { status: 502 });
  }
}
