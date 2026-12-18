import vi from '../messages/vi.json';
import en from '../messages/en.json';

export const locales = ['vi', 'en'] as const;
export type Locale = (typeof locales)[number];
export type Messages = typeof vi;

// en phải có đủ khóa như vi (kiểm lúc typecheck) nên không cần fallback lúc chạy (Q11).
const all: Record<Locale, Messages> = { vi, en };

export const isLocale = (v: string | undefined): v is Locale =>
  typeof v === 'string' && (locales as readonly string[]).includes(v);
export const getMessages = (locale: Locale): Messages => all[locale];
