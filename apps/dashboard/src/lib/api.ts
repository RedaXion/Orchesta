const DEFAULT_API_BASE =
  import.meta.env.VITE_API_BASE_URL || 'https://orchesta-control-plane.redaxion.workers.dev';

const STORAGE_KEY_TOKEN = 'orchesta_admin_api_key';
const STORAGE_KEY_URL = 'orchesta_api_base_url';

export function getApiBaseUrl(): string {
  return localStorage.getItem(STORAGE_KEY_URL) || DEFAULT_API_BASE;
}

export function setApiBaseUrl(url: string): void {
  localStorage.setItem(STORAGE_KEY_URL, url.replace(/\/+$/, ''));
}

export function getAuthToken(): string {
  return localStorage.getItem(STORAGE_KEY_TOKEN) || '';
}

export function setAuthToken(token: string): void {
  localStorage.setItem(STORAGE_KEY_TOKEN, token.trim());
}

export function clearAuthToken(): void {
  localStorage.removeItem(STORAGE_KEY_TOKEN);
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  const base = getApiBaseUrl();
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new Error('UNAUTHORIZED');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }
  return data as T;
}

export async function fetchHarmonVoiceBlob(text: string, speaker = 'javier'): Promise<Blob> {
  const token = getAuthToken();
  const base = getApiBaseUrl();
  const res = await fetch(`${base}/api/chat/tts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ text, speaker }),
  });
  if (!res.ok) {
    throw new Error(`TTS HTTP ${res.status}`);
  }
  return res.blob();
}
