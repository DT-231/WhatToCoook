import { getAdminMessages } from '@/lib/i18n';
import { adminFetch } from './clientAuth';

export type AuditLogEntry = {
  id: number;
  actor: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  before: unknown;
  after: unknown;
  changedFields: string[];
  summary: string | null;
  createdAt: string;
};

export type AuditLogPageResponse = {
  items: AuditLogEntry[];
  total: number;
};

export type AuditLogFilters = {
  actor?: string;
  action?: string;
  targetType?: string;
  from?: string;
  to?: string;
  page?: number;
  size?: number;
};

const adm = getAdminMessages();

const TARGET_TYPE_LABELS: Record<string, string> = {
  recipe: adm.history.targetTypes.recipe,
  ingredient: adm.history.targetTypes.ingredient,
  unit: adm.history.targetTypes.unit,
  cuisine: adm.history.targetTypes.cuisine,
  policy_page: adm.history.targetTypes.policy_page,
  admin_user: adm.history.targetTypes.admin_user,
};

const ACTION_LABELS: Record<string, string> = {
  RECIPE_CREATE: adm.history.actions.RECIPE_CREATE,
  RECIPE_UPDATE: adm.history.actions.RECIPE_UPDATE,
  RECIPE_STATUS_CHANGE: adm.history.actions.RECIPE_STATUS_CHANGE,
  RECIPE_APPROVE: adm.history.actions.RECIPE_APPROVE,
  RECIPE_REJECT: adm.history.actions.RECIPE_REJECT,
  INGREDIENT_CREATE: adm.history.actions.INGREDIENT_CREATE,
  INGREDIENT_UPDATE: adm.history.actions.INGREDIENT_UPDATE,
  INGREDIENT_DELETE: adm.history.actions.INGREDIENT_DELETE,
  UNIT_CREATE: adm.history.actions.UNIT_CREATE,
  UNIT_UPDATE: adm.history.actions.UNIT_UPDATE,
  UNIT_DELETE: adm.history.actions.UNIT_DELETE,
  CUISINE_CREATE: adm.history.actions.CUISINE_CREATE,
  CUISINE_UPDATE: adm.history.actions.CUISINE_UPDATE,
  CUISINE_DELETE: adm.history.actions.CUISINE_DELETE,
  IMPORT_CREATE: adm.history.actions.IMPORT_CREATE,
  PASSWORD_RESET: adm.history.actions.PASSWORD_RESET,
  POLICY_DRAFT_CREATE: adm.history.actions.POLICY_DRAFT_CREATE,
  POLICY_DRAFT_UPDATE: adm.history.actions.POLICY_DRAFT_UPDATE,
  POLICY_PUBLISH: adm.history.actions.POLICY_PUBLISH,
};

export const AUDIT_TARGET_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: adm.history.targetTypes.all },
  { value: 'recipe', label: adm.history.targetTypes.recipe },
  { value: 'ingredient', label: adm.history.targetTypes.ingredient },
  { value: 'unit', label: adm.history.targetTypes.unit },
  { value: 'cuisine', label: adm.history.targetTypes.cuisine },
  { value: 'policy_page', label: adm.history.targetTypes.policy_page },
  { value: 'admin_user', label: adm.history.targetTypes.admin_user },
];

export const AUDIT_ACTION_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: adm.history.actions.all },
  { value: 'RECIPE_CREATE', label: adm.history.actionFilters.RECIPE_CREATE },
  { value: 'RECIPE_UPDATE', label: adm.history.actionFilters.RECIPE_UPDATE },
  { value: 'RECIPE_STATUS_CHANGE', label: adm.history.actionFilters.RECIPE_STATUS_CHANGE },
  { value: 'RECIPE_APPROVE', label: adm.history.actionFilters.RECIPE_APPROVE },
  { value: 'RECIPE_REJECT', label: adm.history.actionFilters.RECIPE_REJECT },
  { value: 'INGREDIENT_CREATE', label: adm.history.actions.INGREDIENT_CREATE },
  { value: 'INGREDIENT_UPDATE', label: adm.history.actions.INGREDIENT_UPDATE },
  { value: 'INGREDIENT_DELETE', label: adm.history.actions.INGREDIENT_DELETE },
  { value: 'UNIT_CREATE', label: adm.history.actions.UNIT_CREATE },
  { value: 'UNIT_UPDATE', label: adm.history.actions.UNIT_UPDATE },
  { value: 'UNIT_DELETE', label: adm.history.actions.UNIT_DELETE },
  { value: 'CUISINE_CREATE', label: adm.history.actions.CUISINE_CREATE },
  { value: 'CUISINE_UPDATE', label: adm.history.actions.CUISINE_UPDATE },
  { value: 'CUISINE_DELETE', label: adm.history.actions.CUISINE_DELETE },
  { value: 'IMPORT_CREATE', label: adm.history.actions.IMPORT_CREATE },
  { value: 'PASSWORD_RESET', label: adm.history.actions.PASSWORD_RESET },
  { value: 'POLICY_DRAFT_CREATE', label: adm.history.actions.POLICY_DRAFT_CREATE },
  { value: 'POLICY_DRAFT_UPDATE', label: adm.history.actions.POLICY_DRAFT_UPDATE },
  { value: 'POLICY_PUBLISH', label: adm.history.actions.POLICY_PUBLISH },
];

export function formatAuditTargetType(targetType: string): string {
  return TARGET_TYPE_LABELS[targetType] ?? targetType;
}

export function formatAuditAction(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export function buildAdminAuditQuery(filters: AuditLogFilters): string {
  const params = new URLSearchParams();
  if (filters.actor?.trim()) params.set('actor', filters.actor.trim());
  if (filters.action?.trim()) params.set('action', filters.action.trim());
  if (filters.targetType?.trim()) params.set('targetType', filters.targetType.trim());
  if (filters.from?.trim()) params.set('from', filters.from.trim());
  if (filters.to?.trim()) params.set('to', filters.to.trim());
  params.set('page', String(filters.page ?? 0));
  params.set('size', String(filters.size ?? 20));
  return `/api/admin/audit?${params.toString()}`;
}

export function listAdminAuditLogs(filters: AuditLogFilters): Promise<AuditLogPageResponse> {
  return adminFetch<AuditLogPageResponse>(buildAdminAuditQuery(filters));
}

/** Chuyển snapshot JSON before/after thành từng dòng key: value dễ đọc trong hộp thoại chi tiết. */
export function formatAuditSnapshotLines(value: unknown): string[] {
  if (value === null || value === undefined) {
    return [];
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return ['{}'];
    return entries.map(([key, v]) => `${key}: ${formatAuditValue(v)}`);
  }
  return [formatAuditValue(value)];
}

function formatAuditValue(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return '—';
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
