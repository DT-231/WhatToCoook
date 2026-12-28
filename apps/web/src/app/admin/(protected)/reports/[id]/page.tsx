import { redirect, notFound } from 'next/navigation';
import { AdminReportDetailClient } from '@/components/admin/AdminReportDetailClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
export const dynamic = 'force-dynamic';
export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) notFound();
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') redirect(buildAdminLoginHref(`/admin/reports/${id}`, session.hadSessionCookie));
  if (session.status !== 'authenticated') return null;
  return <AdminReportDetailClient id={id} />;
}
