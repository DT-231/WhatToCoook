import type { Messages } from '@/lib/i18n';

export const MEMBER_PASSWORD_MIN_CODE_POINTS = 15;
export const MEMBER_PASSWORD_MAX_UTF8_BYTES = 72;
export const MEMBER_DISPLAY_NAME_MAX_CODE_POINTS = 80;
export const MEMBER_EMAIL_MAX_LENGTH = 320;

const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

export function containsDisallowedControlOrLineBreak(value: string): boolean {
  for (let i = 0; i < value.length; ) {
    const cp = value.codePointAt(i)!;
    const isSurrogate = cp >= 0xd800 && cp <= 0xdfff;
    const isIsoControl = cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f);
    if (isIsoControl || isSurrogate || cp === 0x2028 || cp === 0x2029 || cp === 0xfffe || cp === 0xffff) {
      return true;
    }
    i += cp > 0xffff ? 2 : 1;
  }
  return false;
}

export function countUnicodeCodePoints(value: string): number {
  return Array.from(value).length;
}

export function validateEmailField(
  raw: string,
  v: Messages['member']['validation'],
): string | undefined {
  if (containsDisallowedControlOrLineBreak(raw)) {
    return v.emailInvalid;
  }
  const canonical = raw.trim().toLowerCase();
  if (!canonical) {
    return v.emailRequired;
  }
  if (canonical.length > MEMBER_EMAIL_MAX_LENGTH || !EMAIL_RE.test(canonical)) {
    return v.emailInvalid;
  }
  return undefined;
}

export function normalizeDisplayNameT04(raw: string): string {
  // Khớp NameNormalizer.normalize (T04): NFC -> trim ECMAScript -> gộp khoảng trắng -> lowercase.
  const trimmed = raw.normalize('NFC').replace(/^[\s\uFEFF]+|[\s\uFEFF]+$/g, '');
  if (!trimmed) {
    return '';
  }
  return trimmed.replace(/[\s\uFEFF]+/g, ' ').toLowerCase();
}

export function validateDisplayNameField(
  raw: string,
  v: Messages['member']['validation'],
): string | undefined {
  if (containsDisallowedControlOrLineBreak(raw)) {
    return v.displayNameInvalid;
  }
  const normalized = normalizeDisplayNameT04(raw);
  const cpCount = countUnicodeCodePoints(normalized);
  if (cpCount < 1 || cpCount > MEMBER_DISPLAY_NAME_MAX_CODE_POINTS) {
    return v.displayNameInvalid;
  }
  return undefined;
}

export function validateNewPasswordField(
  raw: string,
  v: Messages['member']['validation'],
): string | undefined {
  if (!raw || raw.trim().length === 0) {
    return v.passwordRequired;
  }
  if (containsDisallowedControlOrLineBreak(raw)) {
    return v.passwordControlChars;
  }
  if (countUnicodeCodePoints(raw) < MEMBER_PASSWORD_MIN_CODE_POINTS) {
    return v.passwordMinLength;
  }
  if (new TextEncoder().encode(raw).length > MEMBER_PASSWORD_MAX_UTF8_BYTES) {
    return v.passwordTooLong;
  }
  return undefined;
}

export function validateConfirmPasswordField(
  password: string,
  confirmPassword: string,
  v: Messages['member']['validation'],
): string | undefined {
  if (password !== confirmPassword) {
    return v.passwordMismatch;
  }
  return undefined;
}
