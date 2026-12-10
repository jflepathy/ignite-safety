import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/api-auth';
import { checkMailbox, inspectDrafts, mailboxAddress, mailboxConfigured, probeMailServer } from '@/lib/mailbox-drafts';
import { NextRequest } from 'next/server';

/** Is the mailbox set up? ?check=1 also logs in to confirm (admin). */
export async function GET(req: NextRequest) {
  const { session, error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const configured = mailboxConfigured();
  if (req.nextUrl.searchParams.get('drafts') === '1' && session!.user.role === 'ADMIN' && configured) {
    try {
      return NextResponse.json(await inspectDrafts());
    } catch (e: any) {
      return NextResponse.json({ error: e?.message ?? String(e) });
    }
  }
  if (req.nextUrl.searchParams.get('probe') === '1' && session!.user.role === 'ADMIN') {
    try {
      return NextResponse.json({ configured, greeting: await probeMailServer() });
    } catch (e: any) {
      return NextResponse.json({ configured, error: e?.message ?? String(e) });
    }
  }
  if (configured && req.nextUrl.searchParams.get('check') === '1' && session!.user.role === 'ADMIN') {
    try {
      const r = await checkMailbox();
      return NextResponse.json({ configured, email: mailboxAddress(), ok: true, drafts: r.drafts });
    } catch (e: any) {
      return NextResponse.json({ configured, email: mailboxAddress(), ok: false, error: e?.message ?? String(e) });
    }
  }
  return NextResponse.json({ configured, email: mailboxAddress() });
}
