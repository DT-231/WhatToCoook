import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { getAdminMessages } from '@/lib/i18n';

export default function AdminPolicyNotFound() {
  const adm = getAdminMessages();

  return (
    <ErrorPageTemplate
      symbol="?"
      errorKind="404"
      title={adm.errors.policyNotFoundTitle}
      description={adm.errors.policyNotFoundDesc}
      primaryLink={{ href: '/admin/policies', label: adm.errors.policyNotFoundPrimary }}
    />
  );
}
