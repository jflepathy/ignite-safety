import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { connectWithCode, readState } from '@/lib/outlook';

/** Microsoft sends the user back here after sign-in. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const state = await readState(q.get('state') ?? '').catch(() => null);
  const back = (status: string) => {
    const r = state?.r ?? '/billing';
    return NextResponse.redirect(new URL(`${r}${r.includes('?') ? '&' : '?'}outlook=${encodeURIComponent(status)}`, req.url));
  };
  const session = await getServerSession(authOptions);
  if (!state || !session || session.user.id !== state.u) return back('failed');
  if (q.get('error')) return back(q.get('error') === 'access_denied' ? 'cancelled' : 'failed');
  try {
    await connectWithCode(state.u, q.get('code') ?? '', req.nextUrl.origin);
    return back('connected');
  } catch (e: any) {
    console.error('outlook connect', e?.message);
    return back('failed');
  }
}
