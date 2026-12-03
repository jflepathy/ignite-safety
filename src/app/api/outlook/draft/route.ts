import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { z } from 'zod';
import { buildMime, mailboxAddress, mailboxConfigured, saveDraft } from '@/lib/mailbox-drafts';
import { estimateEmail, invoiceEmail } from '@/lib/document-email';

/**
 * Put an invoice / quote email (PDF attached) into the company mailbox's
 * Drafts folder, where Outlook picks it up. Nothing is sent: the user opens
 * the draft in Outlook, checks it and presses Send.
 */
export async function POST(req: NextRequest) {
  const { session, error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const parsed = z.object({ type: z.enum(['invoice', 'estimate']), id: z.string().min(1) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'bad request' }, { status: 400 });
  if (!mailboxConfigured()) return NextResponse.json({ error: 'The mailbox is not set up on the server yet.' }, { status: 503 });

  const { type, id } = parsed.data;
  let email;
  try {
    email = type === 'invoice' ? await invoiceEmail(id, req.nextUrl.origin) : await estimateEmail(id, req.nextUrl.origin);
  } catch (e: any) {
    return NextResponse.json({ error: `Could not build the PDF: ${e?.message ?? e}` }, { status: 500 });
  }
  if (!email) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const settings = await prisma.appSettings.findUnique({ where: { id: 1 }, select: { companyName: true } });
  const to = email.to ? email.to.split(/[;,\s]+/).filter((x) => x.includes('@')) : [];
  try {
    const folder = await saveDraft(
      buildMime({
        fromName: settings?.companyName ?? 'Ignite Safety',
        from: mailboxAddress()!,
        to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        attachments: [{ name: email.fileName, contentType: 'application/pdf', base64: email.pdfBase64 }],
      })
    );
    await prisma.auditLog
      .create({
        data: {
          userId: session!.user.id,
          action: type === 'invoice' ? 'INVOICE_EMAIL_DRAFTED' : 'ESTIMATE_EMAIL_DRAFTED',
          entityType: type === 'invoice' ? 'Invoice' : 'Estimate',
          entityId: id,
          metadata: { number: email.number, to: email.to },
        },
      })
      .catch(() => null);
    return NextResponse.json({ ok: true, folder, to: to.join(', '), subject: email.subject });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'Could not save the draft.' }, { status: 502 });
  }
}
