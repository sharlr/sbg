export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

/** Same-origin call to /api/v1 (cookie session). Throws ApiError with the API's safe message. */
export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method: init.method ?? 'GET',
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'ERROR', data?.error?.message ?? res.statusText);
  return data as T;
}

export interface Me {
  user: { id: string; email: string | null; username?: string | null; theme?: string | null; locale?: string | null; displayName?: string | null; avatarData?: string | null; lastLoginAt?: string; createdAt?: string };
  isPlatformAdmin: boolean;
  tenants: { slug: string; name: string; status: string }[];
}
