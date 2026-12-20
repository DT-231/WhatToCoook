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

const TARGET_TYPE_LABELS: Record<string, string> = {
  recipe: 'Công thức',
  ingredient: 'Nguyên liệu',
  unit: 'Đơn vị',
  cuisine: 'Nhóm ẩm thực',
  admin_user: 'Tài khoản admin',
};

const ACTION_LABELS: Record<string, string> = {
  RECIPE_CREATE: 'Tạo mới',
  RECIPE_UPDATE: 'Cập nhật',
  RECIPE_STATUS_CHANGE: 'Đổi trạng thái',
  RECIPE_APPROVE: 'Chấp nhận',
  RECIPE_REJECT: 'Từ chối',
  INGREDIENT_CREATE: 'Thêm nguyên liệu',
  INGREDIENT_UPDATE: 'Sửa nguyên liệu',
  INGREDIENT_DELETE: 'Xóa nguyên liệu',
  UNIT_CREATE: 'Thêm đơn vị',
  UNIT_UPDATE: 'Sửa đơn vị',
  UNIT_DELETE: 'Xóa đơn vị',
  CUISINE_CREATE: 'Thêm nhóm ẩm thực',
  CUISINE_UPDATE: 'Sửa nhóm ẩm thực',
  CUISINE_DELETE: 'Xóa nhóm ẩm thực',
  IMPORT_CREATE: 'Import JSON',
  PASSWORD_RESET: 'Đặt lại mật khẩu',
};

export const AUDIT_TARGET_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'Tất cả' },
  { value: 'recipe', label: 'Công thức' },
  { value: 'ingredient', label: 'Nguyên liệu' },
  { value: 'unit', label: 'Đơn vị' },
  { value: 'cuisine', label: 'Nhóm ẩm thực' },
  { value: 'admin_user', label: 'Tài khoản admin' },
];

export const AUDIT_ACTION_FILTER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'Mọi hành động' },
  { value: 'RECIPE_CREATE', label: 'Tạo công thức' },
  { value: 'RECIPE_UPDATE', label: 'Cập nhật công thức' },
  { value: 'RECIPE_STATUS_CHANGE', label: 'Đổi trạng thái công thức' },
  { value: 'RECIPE_APPROVE', label: 'Duyệt công thức' },
  { value: 'RECIPE_REJECT', label: 'Từ chối công thức' },
  { value: 'INGREDIENT_CREATE', label: 'Thêm nguyên liệu' },
  { value: 'INGREDIENT_UPDATE', label: 'Sửa nguyên liệu' },
  { value: 'INGREDIENT_DELETE', label: 'Xóa nguyên liệu' },
  { value: 'UNIT_CREATE', label: 'Thêm đơn vị' },
  { value: 'UNIT_UPDATE', label: 'Sửa đơn vị' },
  { value: 'UNIT_DELETE', label: 'Xóa đơn vị' },
  { value: 'CUISINE_CREATE', label: 'Thêm nhóm ẩm thực' },
  { value: 'CUISINE_UPDATE', label: 'Sửa nhóm ẩm thực' },
  { value: 'CUISINE_DELETE', label: 'Xóa nhóm ẩm thực' },
  { value: 'IMPORT_CREATE', label: 'Import JSON' },
  { value: 'PASSWORD_RESET', label: 'Đặt lại mật khẩu' },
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
