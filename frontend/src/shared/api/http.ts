const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly fields: string[] = [],
    /** Extra fields of the error body, e.g. `unavailableSeatIds` of SEAT_CONFLICT (UC07 A1). */
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

// CSRF token lives in memory only (never localStorage): it is re-fetched from GET /auth/me on reload.
let csrfToken: string | null = null;
export const setCsrfToken = (token: string | null) => {
  csrfToken = token;
};

type Options = { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown };

export async function apiRequest<T>(
  path: string,
  { method = 'GET', body }: Options = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: 'same-origin', // HttpOnly session cookie
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR');
  }

  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => ({}))) as {
    error?: { code?: string; fields?: string[] } & Record<string, unknown>;
  };
  if (!response.ok)
    throw new ApiError(
      response.status,
      payload.error?.code ?? 'UNKNOWN',
      payload.error?.fields,
      payload.error ?? {},
    );
  return payload as T;
}
