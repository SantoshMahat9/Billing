const BASE_URL = import.meta.env.VITE_API_URL ?? '';
const TOKEN_KEY = 'puja.token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: { field: string; message: string }[] = [],
  ) {
    super(message);
  }
}

let unauthorizedHandler = () => {};
export function onUnauthorized(handler: () => void) {
  unauthorizedHandler = handler;
}

export async function api<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {},
): Promise<T> {
  const token = tokenStore.get();
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/api${path}`, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server');
  }

  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = data?.error;
    if (error?.code === 'UNAUTHORIZED') {
      tokenStore.clear();
      unauthorizedHandler();
    }
    // A response that is not from our API usually means the server is not running.
    throw new ApiError(
      response.status,
      error?.code ?? 'NETWORK',
      error?.message ?? 'Cannot reach the server',
      error?.details,
    );
  }
  return data as T;
}

/** Downloads a file (such as a PDF) from the API with the signed-in user's token. */
export async function apiBlob(path: string): Promise<Blob> {
  const token = tokenStore.get();
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/api${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server');
  }
  if (!response.ok) {
    const error = (await response.json().catch(() => null))?.error;
    if (error?.code === 'UNAUTHORIZED') {
      tokenStore.clear();
      unauthorizedHandler();
    }
    throw new ApiError(response.status, error?.code ?? 'NETWORK', error?.message ?? 'Cannot reach the server');
  }
  return response.blob();
}
