import { AdminForbiddenView } from '@/components/admin/AdminForbiddenView';
import { AdminPublicFrame } from '@/components/admin/AdminShell';
import { getServerAdminSession } from '@/lib/admin/serverAuth';

export default async function AdminForbiddenPage() {
  const session = await getServerAdminSession();
  const username = session.status === 'forbidden' ? session.username : undefined;

  return (
    <AdminPublicFrame>
      <AdminForbiddenView username={username} />
    </AdminPublicFrame>
  );
}
