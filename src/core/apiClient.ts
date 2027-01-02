/** Server address compiled into the build; empty means the API is served from the page's own origin. */
const RAW_API_URL = (import.meta.env?.VITE_API_URL ?? '').replace(/\/+$/, '');
const API_BASE = RAW_API_URL.endsWith('/api/v1') ? RAW_API_URL : `${RAW_API_URL}/api/v1`;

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
    return (
      this.status === 0 ||
      this.status === 502 ||
      this.status === 504 ||
      this.code === 'BACKEND_NOT_CONNECTED'
    );
  }
}

export function toApiError(status: number, body: unknown): ApiError {
  const payload = body as { detail?: unknown; error?: unknown } | null;
  const detail = payload?.detail;
  if (typeof detail === 'string') return new ApiError(status, `HTTP_${status}`, detail);
  if (Array.isArray(detail)) {
    const text = detail
      .map((item: { msg?: string }) => (item.msg ?? '').replace(/^Value error, /, ''))
      .filter(Boolean)
      .join(' ');
    return new ApiError(status, 'VALIDATION_ERROR', text);
  }
  if (
    detail === undefined &&
    typeof payload?.error === 'string' &&
    /missing authorization header/i.test(payload.error)
  ) {
    return new ApiError(status, 'BACKEND_NOT_CONNECTED', '');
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

export interface ApiRequest {
  method?: string;
  /** Sent as JSON, except for a form. */
  body?: unknown;
  headers?: Record<string, string>;
  /** Resolves with the file itself instead of parsed JSON. */
  asBlob?: boolean;
}

export async function callApi<T>(
  path: string,
  init: ApiRequest & { token?: string | null } = {}
): Promise<T> {
  const headers: Record<string, string> = { ...init.headers };
  // The browser sets the multipart boundary of a form itself.
  const isForm = init.body instanceof FormData;
  if (init.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: isForm ? (init.body as FormData) : JSON.stringify(init.body),
    });
    // A static host without the API answers with an HTML page, which fails to parse here.
    body = init.asBlob && response.ok ? await response.blob() : await response.json();
  } catch {
    throw new ApiError(0, 'UNREACHABLE', '');
  }
  if (!response.ok) throw toApiError(response.status, body);
  return body as T;
}
