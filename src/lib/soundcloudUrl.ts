export type VideoPlatform =
  | 'youtube'
  | 'facebook'
  | 'tiktok'
  | 'instagram'
  | 'generic';
export type AudioPlatform = 'soundcloud' | 'spotify';
export type SupportedPlatform = AudioPlatform | VideoPlatform;
export type SpotifyResourceType = 'track' | 'playlist' | 'album';

export interface ValidatedTrackUrl {
  valid: true;
  platform: SupportedPlatform;
  mediaCategory: 'audio' | 'video';
  url: string;
  originalUrl: string;
  isShortLink: boolean;
  isPlaylist: boolean;
  host: string;
  spotifyTrackId?: string;
  spotifyResourceType?: SpotifyResourceType;
  spotifyId?: string;
  youtubeVideoId?: string;
  tiktokResourceType?: 'video' | 'playlist' | 'collection' | 'shortdrama';
  tiktokSeriesId?: string;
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

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

const ALLOWED_FACEBOOK_HOSTS = new Set([
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'web.facebook.com',
  'fb.watch',
]);

const ALLOWED_TIKTOK_HOSTS = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'm.tiktok.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
]);

const ALLOWED_INSTAGRAM_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
]);

export function isVideoPlatform(platform: SupportedPlatform): platform is VideoPlatform {
  return (
    platform === 'youtube' ||
    platform === 'facebook' ||
    platform === 'tiktok' ||
    platform === 'instagram' ||
    platform === 'generic'
  );
}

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
  'igsh',
  'mibextid',
  'fbclid',
  'is_from_webapp',
  'sender_device',
];

export function isBlockedIpLiteral(ipOrHost: string): boolean {
  const lower = ipOrHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  const ipv4Mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (ipv4Mapped) {
    return isBlockedIpLiteral(ipv4Mapped[1]);
  }

  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '::' ||
    lower.startsWith('fe80:') ||
    lower.startsWith('fc') ||
    lower.startsWith('fd')
  ) {
    return true;
  }

  // Block integer/hex/octal obfuscated IP literals
  if (/^\d+$/.test(lower) || /^0x[0-9a-f]+$/i.test(lower)) {
    return true;
  }

  if (/^127\./.test(lower)) return true;
  if (/^0\./.test(lower)) return true;
  if (/^10\./.test(lower)) return true;
  if (/^192\.168\./.test(lower)) return true;
  if (/^169\.254\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(lower)) return true;
  if (/^192\.0\.0\./.test(lower) || /^192\.0\.2\./.test(lower)) return true;
  if (/^198\.18\./.test(lower) || /^198\.19\./.test(lower)) return true;
  return false;
}

export function isBlockedPublicHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.arpa')
  ) {
    return true;
  }
  if (isBlockedIpLiteral(lower)) return true;
  if (!lower.includes('.')) return true;
  return false;
}

export function extractFirstUrlFromText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  if (urlMatch) {
    return urlMatch[0].replace(/[),.!?;:]+$/, '');
  }

  const bareDomainRegex =
    /(?:^|\s)((?:[a-z0-9-]+\.)+[a-z]{2,24}\/[^\s<>"{}|\\^`[\]]+)/i;
  const bareMatch = trimmed.match(bareDomainRegex);
  if (bareMatch?.[1]) {
    return `https://${bareMatch[1].replace(/[),.!?;:]+$/, '')}`;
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
      mediaCategory: 'audio',
      url: normalized.toString(),
      originalUrl,
      isShortLink: true,
      isPlaylist: false,
      host,
    };
  }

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
      mediaCategory: 'audio',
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
    mediaCategory: 'audio',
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

function validateYouTubeUrl(
  normalized: URL,
  originalUrl: string,
  host: string
): TrackUrlValidationResult {
  const pathSegments = normalized.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  let videoId: string | undefined;

  if (host === 'youtu.be') {
    videoId = pathSegments[0];
  } else if (pathSegments[0] === 'watch') {
    videoId = normalized.searchParams.get('v')?.trim() || undefined;
  } else if (
    pathSegments[0] === 'shorts' ||
    pathSegments[0] === 'live' ||
    pathSegments[0] === 'embed'
  ) {
    videoId = pathSegments[1];
  }

  if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
    return {
      valid: false,
      error:
        'Lien YouTube incomplet. Veuillez envoyer le lien direct d’une vidéo ou d’un Short YouTube.',
    };
  }

  const canonicalUrl =
    pathSegments[0] === 'shorts'
      ? `https://www.youtube.com/shorts/${videoId}`
      : `https://www.youtube.com/watch?v=${videoId}`;

  return {
    valid: true,
    platform: 'youtube',
    mediaCategory: 'video',
    url: canonicalUrl,
    originalUrl,
    isShortLink: host === 'youtu.be',
    isPlaylist: false,
    host: 'www.youtube.com',
    youtubeVideoId: videoId,
  };
}

function validateFacebookUrl(
  normalized: URL,
  originalUrl: string,
  host: string
): TrackUrlValidationResult {
  const pathSegments = normalized.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (host === 'fb.watch') {
    if (pathSegments.length < 1) {
      return { valid: false, error: 'Lien court fb.watch incomplet.' };
    }
    return {
      valid: true,
      platform: 'facebook',
      mediaCategory: 'video',
      url: normalized.toString(),
      originalUrl,
      isShortLink: true,
      isPlaylist: false,
      host,
    };
  }

  const hasVideoQuery =
    normalized.pathname === '/watch' ||
    normalized.pathname === '/watch/'
      ? Boolean(normalized.searchParams.get('v'))
      : false;
  const hasVideoPath =
    hasVideoQuery ||
    pathSegments.includes('videos') ||
    pathSegments[0] === 'reel' ||
    (pathSegments[0] === 'share' &&
      (pathSegments[1] === 'v' || pathSegments[1] === 'r' || pathSegments[1] === 'p'));

  if (!hasVideoPath) {
    return {
      valid: false,
      error:
        'Lien Facebook non reconnu comme vidéo. Envoyez un lien facebook.com/watch?v=..., /reel/... ou fb.watch/...',
    };
  }

  return {
    valid: true,
    platform: 'facebook',
    mediaCategory: 'video',
    url: normalized.toString(),
    originalUrl,
    isShortLink: pathSegments[0] === 'share',
    isPlaylist: false,
    host,
  };
}

function validateTikTokUrl(
  normalized: URL,
  originalUrl: string,
  host: string
): TrackUrlValidationResult {
  const pathSegments = normalized.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  const isShort =
    host === 'vm.tiktok.com' ||
    host === 'vt.tiktok.com' ||
    pathSegments[0] === 't';

  if (isShort) {
    if (pathSegments.length < 1 || (pathSegments[0] === 't' && pathSegments.length < 2)) {
      return { valid: false, error: 'Lien court TikTok incomplet.' };
    }
    return {
      valid: true,
      platform: 'tiktok',
      mediaCategory: 'video',
      url: normalized.toString(),
      originalUrl,
      isShortLink: true,
      isPlaylist: false,
      host,
      tiktokResourceType: 'video',
    };
  }

  // TikTok Short Drama URL: /shortdrama/episode/<dramaId>/<epNum> or /shortdrama/<dramaId>
  if (pathSegments[0]?.toLowerCase() === 'shortdrama') {
    const rawDramaSlug =
      pathSegments[1]?.toLowerCase() === 'episode' ? pathSegments[2] : pathSegments[1];
    const dramaIdMatch = rawDramaSlug?.match(/(\d{6,25})$/);
    if (dramaIdMatch) {
      return {
        valid: true,
        platform: 'tiktok',
        mediaCategory: 'video',
        url: normalized.toString(),
        originalUrl,
        isShortLink: false,
        isPlaylist: true,
        host: 'www.tiktok.com',
        tiktokResourceType: 'shortdrama',
        tiktokSeriesId: dramaIdMatch[1],
      };
    }
  }

  // TikTok Creator Playlist / Collection URL: /@user/playlist/<name>-<id> or /@user/collection/<name>-<id>
  if (
    pathSegments.length >= 3 &&
    pathSegments[0].startsWith('@') &&
    (pathSegments[1] === 'playlist' || pathSegments[1] === 'collection')
  ) {
    const idMatch = pathSegments[2].match(/(\d{6,25})$/);
    if (idMatch) {
      const resourceType =
        pathSegments[1] === 'collection' ? 'collection' : 'playlist';
      return {
        valid: true,
        platform: 'tiktok',
        mediaCategory: 'video',
        url: `https://www.tiktok.com/${pathSegments[0]}/${resourceType}/${pathSegments[2]}`,
        originalUrl,
        isShortLink: false,
        isPlaylist: true,
        host: 'www.tiktok.com',
        tiktokResourceType: resourceType,
        tiktokSeriesId: idMatch[1],
      };
    }
  }

  const isVideoPath =
    pathSegments.length >= 3 &&
    pathSegments[1] === 'video' &&
    /^\d{6,25}$/.test(pathSegments[2]);

  if (!isVideoPath) {
    return {
      valid: false,
      error:
        'Lien TikTok incomplet. Envoyez le lien d’une vidéo, d’un épisode ou d’une playlist/série TikTok (/@compte/video/..., /@compte/playlist/... ou vm.tiktok.com/...).',
    };
  }

  return {
    valid: true,
    platform: 'tiktok',
    mediaCategory: 'video',
    url: `https://www.tiktok.com/${pathSegments[0]}/video/${pathSegments[2]}`,
    originalUrl,
    isShortLink: false,
    isPlaylist: false,
    host: 'www.tiktok.com',
    tiktokResourceType: 'video',
  };
}

function validateInstagramUrl(
  normalized: URL,
  originalUrl: string,
  host: string
): TrackUrlValidationResult {
  const pathSegments = normalized.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (host === 'instagr.am') {
    if (pathSegments.length < 1) {
      return { valid: false, error: 'Lien court instagr.am incomplet.' };
    }
    return {
      valid: true,
      platform: 'instagram',
      mediaCategory: 'video',
      url: normalized.toString(),
      originalUrl,
      isShortLink: true,
      isPlaylist: false,
      host,
    };
  }

  const kind = pathSegments[0]?.toLowerCase();
  const shortcode = pathSegments[1];
  const validKinds = new Set(['reel', 'reels', 'p', 'tv', 'share']);

  if (!kind || !validKinds.has(kind) || !shortcode) {
    return {
      valid: false,
      error:
        'Lien Instagram non reconnu. Envoyez le lien d’un Reel ou d’une vidéo Instagram (/reel/... ou /p/...).',
    };
  }

  const normalizedKind = kind === 'reels' ? 'reel' : kind;

  return {
    valid: true,
    platform: 'instagram',
    mediaCategory: 'video',
    url: `https://www.instagram.com/${normalizedKind}/${shortcode}/`,
    originalUrl,
    isShortLink: kind === 'share',
    isPlaylist: false,
    host: 'www.instagram.com',
  };
}

function parseAndValidateInternal(
  rawInput: string,
  allowPlaylists: boolean,
  allowVideos: boolean
): TrackUrlValidationResult {
  const extracted = extractFirstUrlFromText(rawInput);
  if (!extracted) {
    return {
      valid: false,
      error: 'Veuillez coller un lien URL valide (https://...).',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(extracted);
  } catch {
    return {
      valid: false,
      error:
        'Format de lien invalide. Collez une URL publique commençant par https:// ou un domaine avec chemin (ex. vimeo.com/...).',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      error: 'Seuls les liens HTTPS ou HTTP publics sont acceptés.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (isBlockedPublicHost(host)) {
    return {
      valid: false,
      error: 'Adresse locale, privée ou non autorisée.',
    };
  }

  const normalized = new URL(parsed.toString());
  normalized.username = '';
  normalized.password = '';
  normalized.hash = '';
  for (const param of TRACKING_QUERY_PARAMS) {
    normalized.searchParams.delete(param);
  }

  if (ALLOWED_SPOTIFY_HOSTS.has(host)) {
    normalized.protocol = 'https:';
    return validateSpotifyUrl(normalized, extracted, host, allowPlaylists);
  }

  if (ALLOWED_YOUTUBE_HOSTS.has(host)) {
    normalized.protocol = 'https:';
    if (!allowVideos) {
      return {
        valid: false,
        error: 'Ce lien vidéo YouTube doit être traité via la route vidéo.',
      };
    }
    return validateYouTubeUrl(normalized, extracted, host);
  }

  if (ALLOWED_FACEBOOK_HOSTS.has(host)) {
    normalized.protocol = 'https:';
    if (!allowVideos) {
      return {
        valid: false,
        error: 'Ce lien vidéo Facebook doit être traité via la route vidéo.',
      };
    }
    return validateFacebookUrl(normalized, extracted, host);
  }

  if (ALLOWED_TIKTOK_HOSTS.has(host)) {
    normalized.protocol = 'https:';
    if (!allowVideos) {
      return {
        valid: false,
        error: 'Ce lien vidéo TikTok doit être traité via la route vidéo.',
      };
    }
    return validateTikTokUrl(normalized, extracted, host);
  }

  if (ALLOWED_INSTAGRAM_HOSTS.has(host)) {
    normalized.protocol = 'https:';
    if (!allowVideos) {
      return {
        valid: false,
        error: 'Ce lien vidéo Instagram doit être traité via la route vidéo.',
      };
    }
    return validateInstagramUrl(normalized, extracted, host);
  }

  if (!ALLOWED_SOUNDCLOUD_HOSTS.has(host)) {
    if (!allowVideos) {
      return {
        valid: false,
        error:
          'Ce lien doit être traité via le champ unique ou la route vidéo.',
      };
    }
    return {
      valid: true,
      platform: 'generic',
      mediaCategory: 'video',
      url: normalized.toString(),
      originalUrl: extracted,
      isShortLink: false,
      isPlaylist: false,
      host,
    };
  }

  normalized.protocol = 'https:';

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
      mediaCategory: 'audio',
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
    mediaCategory: 'audio',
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
  return parseAndValidateInternal(rawInput, false, false);
}

export function parseAndValidateMediaUrl(
  rawInput: string
): TrackUrlValidationResult {
  return parseAndValidateInternal(rawInput, true, true);
}

export interface DetectedMediaHint {
  platform: SupportedPlatform;
  kind: 'track' | 'playlist' | 'video' | 'shortlink';
  label: string;
}

export function describeDetectedMediaUrl(
  rawInput: string
): DetectedMediaHint | null {
  if (!rawInput.trim()) return null;
  const parsed = parseAndValidateMediaUrl(rawInput);
  if (!parsed.valid) return null;

  if (parsed.mediaCategory === 'video') {
    switch (parsed.platform) {
      case 'youtube':
        return {
          platform: 'youtube',
          kind: 'video',
          label: parsed.url.includes('/shorts/')
            ? 'YouTube Shorts détecté'
            : 'Vidéo YouTube détectée',
        };
      case 'facebook':
        return {
          platform: 'facebook',
          kind: 'video',
          label: 'Vidéo Facebook détectée',
        };
      case 'tiktok':
        return {
          platform: 'tiktok',
          kind: 'video',
          label:
            parsed.tiktokResourceType === 'playlist' ||
            parsed.tiktokResourceType === 'collection' ||
            parsed.tiktokResourceType === 'shortdrama'
              ? 'Série / Playlist TikTok détectée'
              : 'Vidéo TikTok détectée (détection auto de série)',
        };
      case 'instagram':
        return {
          platform: 'instagram',
          kind: 'video',
          label: 'Vidéo / Reel Instagram détecté',
        };
      case 'generic':
        return {
          platform: 'generic',
          kind: 'video',
          label: `Lien vidéo web (${parsed.host.replace(/^www\./, '')})`,
        };
    }
  }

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

export function sanitizeDownloadFilename(
  artist: string,
  title: string,
  ext: 'mp3' | 'mp4' | 'webm' = 'mp3'
): string {
  const cleanPart = (value: string) =>
    value
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const safeArtist = cleanPart(artist);
  const safeTitle = cleanPart(title) || (ext === 'mp3' ? 'morceau' : 'video');

  const base = safeArtist ? `${safeArtist} - ${safeTitle}` : safeTitle;
  const truncated = base.slice(0, 120).trim();
  return `${truncated}.${ext}`;
}

export function sanitizeZipEntryFilename(
  artist: string,
  title: string,
  usedNames: Set<string>,
  indexPrefix?: number,
  ext: 'mp3' | 'mp4' | 'webm' = 'mp3'
): string {
  const rawName = sanitizeDownloadFilename(artist, title, ext)
    .replace(new RegExp(`\\.${ext}$`, 'i'), '')
    .replace(/\.\.+/g, '.')
    .trim();
  const prefix =
    typeof indexPrefix === 'number' && indexPrefix > 0
      ? `${String(indexPrefix).padStart(2, '0')} - `
      : '';
  const base = `${prefix}${rawName || (ext === 'mp3' ? 'morceau' : 'episode')}`
    .slice(0, 120)
    .trim();

  let candidate = `${base}.${ext}`;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${base.slice(0, 112)} (${counter}).${ext}`;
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
