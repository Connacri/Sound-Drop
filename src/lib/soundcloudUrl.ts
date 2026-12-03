export type SupportedPlatform = 'soundcloud' | 'spotify';
export type SpotifyResourceType = 'track' | 'playlist' | 'album';

export interface ValidatedTrackUrl {
  valid: true;
  platform: SupportedPlatform;
  url: string;
  originalUrl: string;
  isShortLink: boolean;
  isPlaylist: boolean;
  host: string;
  spotifyTrackId?: string;
  spotifyResourceType?: SpotifyResourceType;
  spotifyId?: string;
}

export interface InvalidTrackUrl {
  valid: false;
  error: string;
}

export type TrackUrlValidationResult = ValidatedTrackUrl | InvalidTrackUrl;

// Backwards-compatible type aliases
export type ValidatedSoundCloudUrl = ValidatedTrackUrl;
export type InvalidSoundCloudUrl = InvalidTrackUrl;
export type SoundCloudUrlValidationResult = TrackUrlValidationResult;

const ALLOWED_SOUNDCLOUD_HOSTS = new Set([
  'soundcloud.com',
  'www.soundcloud.com',
  'm.soundcloud.com',
  'on.soundcloud.com',
]);

const ALLOWED_SPOTIFY_HOSTS = new Set([
  'open.spotify.com',
  'play.spotify.com',
  'spotify.link',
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

  if (
    /^(www\.|m\.|on\.)?soundcloud\.com\/\S+/i.test(trimmed) ||
    /^(open\.|play\.)?spotify\.com\/\S+/i.test(trimmed) ||
    /^spotify\.link\/\S+/i.test(trimmed)
  ) {
    const bareMatch = trimmed.match(
      /^(?:(?:www\.|m\.|on\.)?soundcloud\.com|(?:open\.|play\.)?spotify\.com|spotify\.link)\/[^\s<>]+/i
    );
    if (bareMatch) {
      return `https://${bareMatch[0].replace(/[),.!?;:]+$/, '')}`;
    }
  }

  return trimmed;
}

function validateSpotifyUrl(
  normalized: URL,
  originalUrl: string,
  host: string,
  allowPlaylists: boolean
): TrackUrlValidationResult {
  const pathSegments = normalized.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (host === 'spotify.link') {
    if (pathSegments.length < 1) {
      return { valid: false, error: 'Lien court spotify.link incomplet.' };
    }
    return {
      valid: true,
      platform: 'spotify',
      url: normalized.toString(),
      originalUrl,
      isShortLink: true,
      isPlaylist: false,
      host,
    };
  }

  // Handle optional /intl-fr/track/<id> prefix
  const segments =
    pathSegments[0]?.toLowerCase().startsWith('intl-')
      ? pathSegments.slice(1)
      : pathSegments;

  const resourceType = segments[0]?.toLowerCase();
  const resourceId = segments[1];

  if (resourceType === 'playlist' || resourceType === 'album') {
    if (!allowPlaylists) {
      return {
        valid: false,
        error:
          'Les playlists et albums Spotify ne sont pas pris en charge sur cette route. Envoyez le lien d’un morceau individuel (/track/...).',
      };
    }
    if (!resourceId || !/^[A-Za-z0-9]{15,30}$/.test(resourceId)) {
      return {
        valid: false,
        error: `Lien ${resourceType} Spotify invalide.`,
      };
    }
    return {
      valid: true,
      platform: 'spotify',
      url: `https://open.spotify.com/${resourceType}/${resourceId}`,
      originalUrl,
      isShortLink: false,
      isPlaylist: true,
      host: 'open.spotify.com',
      spotifyResourceType: resourceType,
      spotifyId: resourceId,
    };
  }

  if (resourceType !== 'track' || !resourceId || !/^[A-Za-z0-9]{15,30}$/.test(resourceId)) {
    return {
      valid: false,
      error:
        'Lien Spotify non reconnu. Veuillez envoyer le lien d’un morceau, d’une playlist ou d’un album Spotify.',
    };
  }

  return {
    valid: true,
    platform: 'spotify',
    url: `https://open.spotify.com/track/${resourceId}`,
    originalUrl,
    isShortLink: false,
    isPlaylist: false,
    host: 'open.spotify.com',
    spotifyTrackId: resourceId,
    spotifyResourceType: 'track',
    spotifyId: resourceId,
  };
}

function parseAndValidateInternal(
  rawInput: string,
  allowPlaylists: boolean
): TrackUrlValidationResult {
  const extracted = extractFirstUrlFromText(rawInput);
  if (!extracted) {
    return {
      valid: false,
      error: 'Veuillez coller un lien SoundCloud ou Spotify valide.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(extracted);
  } catch {
    return {
      valid: false,
      error:
        'Format de lien invalide. Exemple : https://soundcloud.com/artiste/morceau ou https://open.spotify.com/track/...',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      error: 'Seuls les liens HTTPS ou HTTP SoundCloud et Spotify sont acceptés.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (isBlockedIpOrLocalhost(host)) {
    return {
      valid: false,
      error: 'Adresse locale ou non autorisée.',
    };
  }

  const isSoundCloud = ALLOWED_SOUNDCLOUD_HOSTS.has(host);
  const isSpotify = ALLOWED_SPOTIFY_HOSTS.has(host);

  if (!isSoundCloud && !isSpotify) {
    return {
      valid: false,
      error:
        'Ce lien ne pointe ni vers soundcloud.com ni vers open.spotify.com.',
    };
  }

  const normalized = new URL(parsed.toString());
  normalized.protocol = 'https:';
  normalized.hash = '';
  for (const param of TRACKING_QUERY_PARAMS) {
    normalized.searchParams.delete(param);
  }

  if (isSpotify) {
    return validateSpotifyUrl(normalized, extracted, host, allowPlaylists);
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
      platform: 'soundcloud',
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
        'Lien SoundCloud incomplet. Veuillez envoyer le lien direct vers un morceau ou une playlist.',
    };
  }

  const firstSegment = pathSegments[0].toLowerCase();
  if (NON_TRACK_TOP_SEGMENTS.has(firstSegment)) {
    return {
      valid: false,
      error:
        'Ce lien correspond à une page de navigation SoundCloud et non à un morceau ou une playlist.',
    };
  }

  const isPlaylist =
    pathSegments.length >= 3 && pathSegments[1].toLowerCase() === 'sets';
  if (isPlaylist && !allowPlaylists) {
    return {
      valid: false,
      error:
        'Les playlists (/sets/) ne sont pas prises en charge sur cette route. Envoyez le lien d’un morceau individuel.',
    };
  }

  if (host === 'm.soundcloud.com') {
    normalized.hostname = 'soundcloud.com';
  }

  return {
    valid: true,
    platform: 'soundcloud',
    url: normalized.toString(),
    originalUrl: extracted,
    isShortLink: false,
    isPlaylist,
    host: normalized.hostname,
  };
}

export function parseAndValidateTrackUrl(
  rawInput: string
): TrackUrlValidationResult {
  return parseAndValidateInternal(rawInput, false);
}

export function parseAndValidateMediaUrl(
  rawInput: string
): TrackUrlValidationResult {
  return parseAndValidateInternal(rawInput, true);
}

export interface DetectedMediaHint {
  platform: SupportedPlatform;
  kind: 'track' | 'playlist' | 'shortlink';
  label: string;
}

export function describeDetectedMediaUrl(
  rawInput: string
): DetectedMediaHint | null {
  if (!rawInput.trim()) return null;
  const parsed = parseAndValidateMediaUrl(rawInput);
  if (!parsed.valid) return null;

  if (parsed.isShortLink) {
    return {
      platform: parsed.platform,
      kind: 'shortlink',
      label:
        parsed.platform === 'spotify'
          ? 'Lien court Spotify (morceau ou playlist vérifié à l’analyse)'
          : 'Lien court SoundCloud (morceau ou playlist vérifié à l’analyse)',
    };
  }

  if (parsed.isPlaylist) {
    if (parsed.platform === 'spotify') {
      return {
        platform: 'spotify',
        kind: 'playlist',
        label:
          parsed.spotifyResourceType === 'album'
            ? 'Album Spotify détecté'
            : 'Playlist Spotify détectée',
      };
    }
    return {
      platform: 'soundcloud',
      kind: 'playlist',
      label: 'Playlist SoundCloud détectée',
    };
  }

  return {
    platform: parsed.platform,
    kind: 'track',
    label:
      parsed.platform === 'spotify'
        ? 'Morceau Spotify détecté'
        : 'Morceau SoundCloud détecté',
  };
}

export function parseAndValidateSoundCloudUrl(
  rawInput: string
): TrackUrlValidationResult {
  return parseAndValidateTrackUrl(rawInput);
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
  const safeTitle = cleanPart(title) || 'morceau';

  const base = safeArtist ? `${safeArtist} - ${safeTitle}` : safeTitle;
  const truncated = base.slice(0, 120).trim();
  return `${truncated}.mp3`;
}

export function sanitizeZipEntryFilename(
  artist: string,
  title: string,
  usedNames: Set<string>,
  indexPrefix?: number
): string {
  const rawName = sanitizeDownloadFilename(artist, title)
    .replace(/\.mp3$/i, '')
    .replace(/\.\.+/g, '.')
    .trim();
  const prefix =
    typeof indexPrefix === 'number' && indexPrefix > 0
      ? `${String(indexPrefix).padStart(2, '0')} - `
      : '';
  const base = `${prefix}${rawName || 'morceau'}`.slice(0, 120).trim();

  let candidate = `${base}.mp3`;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${base.slice(0, 112)} (${counter}).mp3`;
    counter += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

export function sanitizeArchiveName(playlistTitle: string): string {
  const cleaned = playlistTitle
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${cleaned || 'SoundDrop_Playlist'}.zip`;
}
