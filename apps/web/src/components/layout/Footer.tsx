import Link from 'next/link';
import type { Locale, Messages } from '@/lib/i18n';
import s from './layout.module.css';

export function Footer({ locale, m }: { locale: Locale; m: Messages }) {
  return (
    <footer className={s.footer}>
      <div className={s.footerBar}>
        <span>{m.app.tagline}</span>
        {/* Link tạm: trang chính sách làm ở T19 */}
        <Link href={`/${locale}`} className={s.footerLink}>{m.nav.policy}</Link>
      </div>
    </footer>
  );
}
