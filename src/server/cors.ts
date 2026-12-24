import type express from 'express';

// Strictly scoped to the bundled Capacitor Android WebView origin (androidScheme: 'https').
// Override or extend via comma-separated CORS_ALLOWED_ORIGINS if ever needed.
export const DEFAULT_ALLOWED_CORS_ORIGINS: readonly string[] = ['https://localhost'];

export function getAllowedCorsOrigins(envValue = process.env['CORS_ALLOWED_ORIGINS']): string[] {
  const trimmed = envValue?.trim();
  if (!trimmed) {
    return [...DEFAULT_ALLOWED_CORS_ORIGINS];
  }
  const parsed = trimmed
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter((origin) => origin.length > 0 && origin !== '*');
  return parsed.length > 0 ? Array.from(new Set(parsed)) : [...DEFAULT_ALLOWED_CORS_ORIGINS];
}

export function isAllowedCorsOrigin(
  origin: string | undefined,
  allowedOrigins: readonly string[] = getAllowedCorsOrigins(),
): boolean {
  if (!origin) return false;
  const normalized = origin.trim().replace(/\/+$/, '');
  if (!normalized || normalized === '*') return false;
  return allowedOrigins.includes(normalized);
}

export function createScopedCorsMiddleware(): express.RequestHandler {
  return (req, res, next) => {
    const origin = req.headers.origin;
    const allowedOrigins = getAllowedCorsOrigins();

    if (origin && isAllowedCorsOrigin(origin, allowedOrigins)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Max-Age', '86400');

      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    } else if (req.method === 'OPTIONS') {
      res.status(403).end();
      return;
    }

    next();
  };
}
