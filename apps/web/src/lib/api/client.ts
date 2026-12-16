export type FieldError = { field: string; code: string; message: string };

/** ProblemDetail (RFC 9457) từ backend, kèm code và errors[]. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly errors: FieldError[] = [],
    message?: string,
  ) {
    super(message ?? code);
  }
}

const base = () => process.env.API_BASE_URL ?? 'http://localhost:8080';

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(base() + path, {
    method,
    cache: 'no-store', // ADR-004 §7: không cache dữ liệu công thức
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const pd = await res.json().catch(() => null);
    throw new ApiError(
      res.status,
      typeof pd?.code === 'string' ? pd.code : 'UNKNOWN',
      Array.isArray(pd?.errors) ? pd.errors : [],
      typeof pd?.detail === 'string' ? pd.detail : undefined,
    );
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const apiGet = <T>(path: string) => request<T>('GET', path);
export const apiPost = <T>(path: string, body: unknown) => request<T>('POST', path, body);
