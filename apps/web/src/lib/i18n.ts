import vi from '../messages/vi.json';
import en from '../messages/en.json';

export const locales = ['vi', 'en'] as const;
export type Locale = (typeof locales)[number];
export type Messages = typeof en;
export type AdminMessages = typeof vi.admin;
export type AdminPolicyMessages = typeof en.admin.policy;

// en phải có đủ khóa public như vi và chỉ thêm admin.policy cho màn quản lý chính sách (T19); các màn admin khác giữ tiếng Việt theo AQ07.
const all: Record<Locale, Messages> = { vi, en };

export const isLocale = (v: string | undefined): v is Locale =>
  typeof v === 'string' && (locales as readonly string[]).includes(v);
export const getMessages = (locale: Locale): Messages => all[locale];
export const getAdminMessages = (): AdminMessages => vi.admin;
export const getPolicyAdminMessages = (locale: Locale): AdminPolicyMessages => all[locale].admin.policy;

export function formatMessage(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match,
  );
}
