import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/api-auth';
import { authorizeUrl, makeState, outlookConfigured } from '@/lib/outlook';

/** Start "Connect Outlook": send the user to Microsoft sign-in. ?return=/billing/invoices/... */
export async function GET(req: NextRequest) {
  const { session, error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const back = req.nextUrl.searchParams.get('return') || '/billing';
  const returnTo = back.startsWith('/') && !back.startsWith('//') ? back : '/billing';
  if (!outlookConfigured()) return NextResponse.redirect(new URL(`${returnTo}${returnTo.includes('?') ? '&' : '?'}outlook=not-configured`, req.url));
  const state = await makeState(session!.user.id, returnTo);
  return NextResponse.redirect(authorizeUrl(req.nextUrl.origin, state));
}
