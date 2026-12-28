/** Server address compiled into the build; empty means the API is served from the page's own origin. */
const API_ORIGIN = (import.meta.env?.VITE_API_URL ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    /** HTTP status, or 0 when the API could not be reached. */
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }

  get isUnreachable(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 504;
  }
}

export function toApiError(status: number, body: unknown): ApiError {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === 'string') return new ApiError(status, `HTTP_${status}`, detail);
  if (Array.isArray(detail)) {
    const text = detail
      .map((item: { msg?: string }) => (item.msg ?? '').replace(/^Value error, /, ''))
      .filter(Boolean)
      .join(' ');
    return new ApiError(status, 'VALIDATION_ERROR', text);
  }
  const { code, message, fields } = (detail ?? {}) as {
    code?: string;
    message?: string;
    fields?: { field: string; message: string }[];
  };
  const fieldErrors = (fields ?? []).map((item) =>
    [item.field, item.message.replace(/^Value error, /, '')].filter(Boolean).join(': ')
  );
  return new ApiError(
    status,
    code ?? `HTTP_${status}`,
    [message, ...fieldErrors].filter(Boolean).join(' · ')
  );
}

export async function callApi<T>(
  path: string,
  init: { method?: string; body?: unknown; token?: string | null } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(`${API_ORIGIN}/api/v1${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    // A static host without the API answers with an HTML page, which fails to parse here.
    body = await response.json();
  } catch {
    throw new ApiError(0, 'UNREACHABLE', '');
  }
  if (!response.ok) throw toApiError(response.status, body);
  return body as T;
}
