import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { outlookConfigured } from '@/lib/outlook';

/** Is Outlook connected for me? */
export async function GET() {
  const { session, error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const c = await prisma.outlookConnection.findUnique({ where: { userId: session!.user.id }, select: { email: true } });
  return NextResponse.json({ configured: outlookConfigured(), connected: !!c, email: c?.email ?? null });
}

/** Disconnect my Outlook (forget the tokens). */
export async function DELETE() {
  const { session, error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  await prisma.outlookConnection.delete({ where: { userId: session!.user.id } }).catch(() => null);
  return NextResponse.json({ ok: true });
}
