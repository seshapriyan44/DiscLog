/**
 * Resolves API endpoint paths cleanly for both web (same-origin relative URLs)
 * and bundled Capacitor Android builds (where VITE_API_BASE_URL points to the
 * hosted Express/PostgreSQL backend).
 */
export function normalizeApiBaseUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) {
      return '';
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getApiBaseUrl(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return normalizeApiBaseUrl(env?.VITE_API_BASE_URL);
  } catch {
    return '';
  }
}

export function resolveApiUrl(path: string, configuredBase?: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base =
    configuredBase !== undefined ? normalizeApiBaseUrl(configuredBase) : getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}
