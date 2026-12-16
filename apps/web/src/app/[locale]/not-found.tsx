import { locale as getLocale } from 'next/root-params';
import { ErrorState } from '@/components/ui/ErrorState';
import { getMessages, isLocale } from '@/lib/i18n';

export default async function NotFound() {
  const l = await getLocale();
  return <ErrorState message={getMessages(isLocale(l) ? l : 'vi').msg.m04} />;
}
