export const DEFAULT_RENDER_API_URL = 'https://sounddrop-bot.onrender.com';
export const API_BASE_URL_STORAGE_KEY = 'sounddrop_api_base_url';

export function normalizeViteBasePath(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export function normalizeApiBaseUrl(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return '';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '';
  }

  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function isStaticPagesHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return lower === 'github.io' || lower.endsWith('.github.io');
}

export interface ResolveApiBaseUrlInput {
  envApiBaseUrl?: string | null;
  storedApiBaseUrl?: string | null;
  currentHostname?: string | null;
  fallbackRenderUrl?: string | null;
}

export function resolveApiBaseUrl(input: ResolveApiBaseUrlInput): string {
  const stored = normalizeApiBaseUrl(input.storedApiBaseUrl);
  if (stored) {
    return stored;
  }

  const fromEnv = normalizeApiBaseUrl(input.envApiBaseUrl);
  if (fromEnv) {
    return fromEnv;
  }

  if (input.currentHostname && isStaticPagesHost(input.currentHostname)) {
    return normalizeApiBaseUrl(
      input.fallbackRenderUrl ?? DEFAULT_RENDER_API_URL
    );
  }

  return '';
}

export function buildApiUrl(path: string, explicitBaseUrl?: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const baseUrl =
    explicitBaseUrl !== undefined
      ? normalizeApiBaseUrl(explicitBaseUrl)
      : getActiveApiBaseUrl();

  return baseUrl ? `${baseUrl}${cleanPath}` : cleanPath;
}

export function getStoredApiBaseUrl(): string {
  if (typeof window === 'undefined') {
    return '';
  }
  try {
    return normalizeApiBaseUrl(
      window.localStorage.getItem(API_BASE_URL_STORAGE_KEY)
    );
  } catch {
    return '';
  }
}

export function setStoredApiBaseUrl(url: string): string {
  const normalized = normalizeApiBaseUrl(url);
  if (typeof window === 'undefined') {
    return normalized;
  }
  try {
    if (normalized) {
      window.localStorage.setItem(API_BASE_URL_STORAGE_KEY, normalized);
    } else {
      window.localStorage.removeItem(API_BASE_URL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors (private mode / quota)
  }
  return normalized;
}

export function getActiveApiBaseUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_API_BASE_URL as string | undefined)
      : undefined;
  const hostname =
    typeof window !== 'undefined' ? window.location.hostname : undefined;

  return resolveApiBaseUrl({
    envApiBaseUrl: envUrl,
    storedApiBaseUrl: getStoredApiBaseUrl(),
    currentHostname: hostname,
  });
}
