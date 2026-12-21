import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { getAdminMessages } from '@/lib/i18n';

export default function AdminRecipeNotFound() {
  const adm = getAdminMessages();
  return (
    <ErrorPageTemplate
      symbol="?"
      errorKind="404"
      title={adm.errors.recipeNotFoundTitle}
      description={adm.errors.recipeNotFoundDesc}
      primaryLink={{ href: '/admin/recipes', label: adm.errors.recipeNotFoundPrimary }}
      secondaryLink={{ href: '/admin', label: adm.common.backToOverview }}
    />
  );
}
