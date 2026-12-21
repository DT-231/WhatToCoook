import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { getAdminMessages } from '@/lib/i18n';

export default function AdminReviewNotFound() {
  const adm = getAdminMessages();
  return (
    <ErrorPageTemplate
      symbol="?"
      errorKind="404"
      title={adm.errors.reviewNotFoundTitle}
      description={adm.errors.reviewNotFoundDesc}
      primaryLink={{ href: '/admin/review', label: adm.errors.reviewNotFoundPrimary }}
      secondaryLink={{ href: '/admin', label: adm.common.backToOverview }}
    />
  );
}
