import { adminFetch } from '@/lib/admin/clientAuth';
import {
  isValidAdminPolicyDetail,
  isValidAdminPolicyHistory,
  isValidAdminPolicyList,
  isValidAdminPolicyVersion,
  type AdminPolicyDetail,
  type AdminPolicyHistoryResponse,
  type AdminPolicySummary,
  type AdminPolicyVersion,
  type PolicyType,
  type PolicyUpsertPayload,
} from './types';

export async function listAdminPolicies(
  fetchImpl?: typeof fetch,
): Promise<{ items: AdminPolicySummary[] }> {
  const raw = await adminFetch<unknown>('/api/admin/policies', { fetchImpl });
  if (!isValidAdminPolicyList(raw)) {
    throw new Error('INVALID_ADMIN_POLICY_LIST_PAYLOAD');
  }
  return raw;
}

export async function getAdminPolicy(
  type: PolicyType,
  fetchImpl?: typeof fetch,
): Promise<AdminPolicyDetail> {
  const raw = await adminFetch<unknown>(`/api/admin/policies/${encodeURIComponent(type)}`, {
    fetchImpl,
  });
  if (!isValidAdminPolicyDetail(raw)) {
    throw new Error('INVALID_ADMIN_POLICY_DETAIL_PAYLOAD');
  }
  return raw;
}

export async function listAdminPolicyVersions(
  type: PolicyType,
  page = 0,
  size = 10,
  fetchImpl?: typeof fetch,
): Promise<AdminPolicyHistoryResponse> {
  const qs = new URLSearchParams({ page: String(page), size: String(size) });
  const raw = await adminFetch<unknown>(
    `/api/admin/policies/${encodeURIComponent(type)}/versions?${qs.toString()}`,
    { fetchImpl },
  );
  if (!isValidAdminPolicyHistory(raw)) {
    throw new Error('INVALID_ADMIN_POLICY_HISTORY_PAYLOAD');
  }
  return raw;
}

export async function getAdminPolicyVersion(
  type: PolicyType,
  versionId: number,
  fetchImpl?: typeof fetch,
): Promise<AdminPolicyVersion> {
  const raw = await adminFetch<unknown>(
    `/api/admin/policies/${encodeURIComponent(type)}/versions/${versionId}`,
    { fetchImpl },
  );
  if (!isValidAdminPolicyVersion(raw)) {
    throw new Error('INVALID_ADMIN_POLICY_VERSION_PAYLOAD');
  }
  return raw;
}

export async function saveAdminPolicyDraft(
  type: PolicyType,
  payload: PolicyUpsertPayload,
  fetchImpl?: typeof fetch,
): Promise<AdminPolicyDetail> {
  const raw = await adminFetch<unknown>(`/api/admin/policies/${encodeURIComponent(type)}/draft`, {
    method: 'PUT',
    body: payload,
    fetchImpl,
  });
  if (!isValidAdminPolicyDetail(raw)) {
    throw new Error('INVALID_ADMIN_POLICY_DETAIL_PAYLOAD');
  }
  return raw;
}

export async function publishAdminPolicy(
  type: PolicyType,
  payload: PolicyUpsertPayload,
  fetchImpl?: typeof fetch,
): Promise<AdminPolicyDetail> {
  const raw = await adminFetch<unknown>(`/api/admin/policies/${encodeURIComponent(type)}/publish`, {
    method: 'POST',
    body: payload,
    fetchImpl,
  });
  if (!isValidAdminPolicyDetail(raw)) {
    throw new Error('INVALID_ADMIN_POLICY_DETAIL_PAYLOAD');
  }
  return raw;
}
