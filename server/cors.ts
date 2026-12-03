export function parseAllowedCorsOrigins(raw?: string | null): Set<string> {
  const result = new Set<string>();
  if (!raw) return result;

  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed === '*') {
      result.add('*');
      continue;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        result.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }

  return result;
}

export function isAllowedCorsOrigin(
  origin: string | undefined,
  extraOriginsRaw?: string | null
): boolean {
  if (!origin) return false;

  const extraOrigins = parseAllowedCorsOrigins(extraOriginsRaw);
  if (extraOrigins.has('*')) {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  if (extraOrigins.has(parsed.origin)) {
    return true;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') {
    return true;
  }

  if (
    parsed.protocol === 'https:' &&
    (host.endsWith('.github.io') || host.endsWith('.onrender.com'))
  ) {
    return true;
  }

  return false;
}
