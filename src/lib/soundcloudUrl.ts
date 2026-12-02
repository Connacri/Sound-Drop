export interface ValidatedSoundCloudUrl {
  valid: true;
  url: string;
  originalUrl: string;
  isShortLink: boolean;
  isPlaylist: boolean;
  host: string;
}

export interface InvalidSoundCloudUrl {
  valid: false;
  error: string;
}

export type SoundCloudUrlValidationResult =
  | ValidatedSoundCloudUrl
  | InvalidSoundCloudUrl;

const ALLOWED_SOUNDCLOUD_HOSTS = new Set([
  'soundcloud.com',
  'www.soundcloud.com',
  'm.soundcloud.com',
  'on.soundcloud.com',
]);

const NON_TRACK_TOP_SEGMENTS = new Set([
  'discover',
  'stream',
  'search',
  'you',
  'settings',
  'upload',
  'charts',
  'stations',
  'pro',
  'pages',
  'terms-of-use',
  'imprint',
  'people',
  'messages',
  'notifications',
]);

const TRACKING_QUERY_PARAMS = [
  'si',
  'ref',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'in',
];

function isBlockedIpOrLocalhost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(lower)) return true;
  if (/^192\.168\./.test(lower)) return true;
  if (/^169\.254\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return true;
  if (/^127\./.test(lower)) return true;
  return false;
}

export function extractFirstUrlFromText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  if (urlMatch) {
    return urlMatch[0].replace(/[),.!?;:]+$/, '');
  }

  if (/^(www\.|m\.|on\.)?soundcloud\.com\/\S+/i.test(trimmed)) {
    const bareMatch = trimmed.match(/^(?:www\.|m\.|on\.)?soundcloud\.com\/[^\s<>]+/i);
    if (bareMatch) {
      return `https://${bareMatch[0].replace(/[),.!?;:]+$/, '')}`;
    }
  }

  return trimmed;
}

export function parseAndValidateSoundCloudUrl(
  rawInput: string
): SoundCloudUrlValidationResult {
  const extracted = extractFirstUrlFromText(rawInput);
  if (!extracted) {
    return {
      valid: false,
      error: 'Veuillez coller un lien SoundCloud valide.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(extracted);
  } catch {
    return {
      valid: false,
      error:
        'Format de lien invalide. Exemple attendu : https://soundcloud.com/artiste/morceau',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      error: 'Seuls les liens HTTPS ou HTTP SoundCloud sont acceptés.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (isBlockedIpOrLocalhost(host) || !ALLOWED_SOUNDCLOUD_HOSTS.has(host)) {
    return {
      valid: false,
      error:
        'Ce lien ne pointe pas vers soundcloud.com. Seuls les liens SoundCloud officiels sont acceptés.',
    };
  }

  const normalized = new URL(parsed.toString());
  normalized.protocol = 'https:';
  normalized.hash = '';
  for (const param of TRACKING_QUERY_PARAMS) {
    normalized.searchParams.delete(param);
  }

  const pathSegments = normalized.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  const isShortLink = host === 'on.soundcloud.com';

  if (isShortLink) {
    if (pathSegments.length < 1) {
      return {
        valid: false,
        error: 'Lien court on.soundcloud.com incomplet.',
      };
    }
    return {
      valid: true,
      url: normalized.toString(),
      originalUrl: extracted,
      isShortLink: true,
      isPlaylist: false,
      host,
    };
  }

  if (pathSegments.length < 2) {
    return {
      valid: false,
      error:
        'Lien SoundCloud incomplet. Veuillez envoyer le lien direct vers un morceau (artiste/titre).',
    };
  }

  const firstSegment = pathSegments[0].toLowerCase();
  if (NON_TRACK_TOP_SEGMENTS.has(firstSegment)) {
    return {
      valid: false,
      error:
        'Ce lien correspond à une page de navigation SoundCloud et non à un morceau individuel.',
    };
  }

  const isPlaylist =
    pathSegments.length >= 3 && pathSegments[1].toLowerCase() === 'sets';
  if (isPlaylist) {
    return {
      valid: false,
      error:
        'Les playlists (/sets/) ne sont pas prises en charge. Envoyez le lien d’un morceau individuel.',
    };
  }

  if (host === 'm.soundcloud.com') {
    normalized.hostname = 'soundcloud.com';
  }

  return {
    valid: true,
    url: normalized.toString(),
    originalUrl: extracted,
    isShortLink: false,
    isPlaylist: false,
    host: normalized.hostname,
  };
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${minutes}:${pad(seconds)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Ko';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}

export function sanitizeDownloadFilename(artist: string, title: string): string {
  const cleanPart = (value: string) =>
    value
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const safeArtist = cleanPart(artist);
  const safeTitle = cleanPart(title) || 'morceau-soundcloud';

  const base = safeArtist ? `${safeArtist} - ${safeTitle}` : safeTitle;
  const truncated = base.slice(0, 120).trim();
  return `${truncated}.mp3`;
}
