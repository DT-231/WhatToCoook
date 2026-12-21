import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import vi from '@/messages/vi.json';
import { formatMessage, getAdminMessages, getMessages, getPolicyAdminMessages, isLocale } from './i18n';

function collectLeafPaths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [prefix];
  }
  return Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([key, child]) => collectLeafPaths(child, prefix ? `${prefix}.${key}` : key));
}

function collectEmptyLeaves(value: unknown, prefix = ''): string[] {
  if (typeof value === 'string') {
    return value.trim().length === 0 ? [prefix] : [];
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    collectEmptyLeaves(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe('i18n message dictionaries', () => {
  it('keeps public vi and en keys strictly aligned and limits en.admin strictly to policy (T19/AQ07)', () => {
    const { admin: viAdmin, ...viPublic } = vi;
    const { admin: enAdmin, ...enPublic } = en;
    expect(viAdmin).toBeDefined();
    expect(Object.keys(enAdmin)).toEqual(['policy']);

    expect(collectLeafPaths(viPublic)).toEqual(collectLeafPaths(enPublic));
    expect(collectLeafPaths(viAdmin.policy)).toEqual(collectLeafPaths(enAdmin.policy));
  });

  it('has no empty string leaves in vi or en dictionaries', () => {
    expect(collectEmptyLeaves(vi)).toEqual([]);
    expect(collectEmptyLeaves(en)).toEqual([]);
  });

  it('resolves messages, admin messages, and formatMessage placeholders cleanly', () => {
    expect(isLocale('vi')).toBe(true);
    expect(isLocale('en')).toBe(true);
    expect(isLocale('fr')).toBe(false);

    expect(getMessages('vi').nav.skipToContent).toBeTruthy();
    expect(getMessages('en').nav.skipToContent).toBeTruthy();
    expect(getAdminMessages().common.brandBadge).toBe('ADMIN');
    expect(getPolicyAdminMessages('vi').list.title).toBe('Chính sách');
    expect(getPolicyAdminMessages('en').list.title).toBe('Policies');

    expect(formatMessage('{count} món ({sec}s)', { count: 3, sec: 12 })).toBe('3 món (12s)');
    expect(formatMessage('Giữ {missing}', {})).toBe('Giữ {missing}');
  });
});
