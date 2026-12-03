import { formatDurationMs } from '../src/lib/soundcloudUrl.ts';

export interface SoundCloudTranscoding {
  url: string;
  preset?: string;
  duration?: number;
  snipped?: boolean;
  format: {
    protocol: 'progressive' | 'hls' | string;
    mime_type: string;
  };
  quality?: string;
}

export interface HydratedSoundCloudTrack {
  id: number;
  title: string;
  artist: string;
  durationMs: number;
  permalinkUrl: string;
  artworkUrl: string | null;
  trackAuthorization: string | null;
  transcodings: SoundCloudTranscoding[];
  isPreviewOnly: boolean;
  policy: string;
  genre: string | null;
  playbackCount: number;
}

export interface HydratedSoundCloudPlaylistEntry {
  id: number;
  hydrated?: HydratedSoundCloudTrack;
}

export interface HydratedSoundCloudPlaylist {
  id: number;
  title: string;
  artist: string;
  permalinkUrl: string;
  artworkUrl: string | null;
  trackCount: number;
  entries: HydratedSoundCloudPlaylistEntry[];
}

const ALLOWED_CDN_SUFFIXES = [
  '.sndcdn.com',
  '.soundcloud.com',
  '.soundcloud.cloud',
  '.akamaized.net',
  '.cloudfront.net',
];

export function isAllowedSoundCloudEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'api-v2.soundcloud.com' || host === 'api.soundcloud.com') {
      return true;
    }
    return ALLOWED_CDN_SUFFIXES.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
    );
  } catch {
    return false;
  }
}

export function upgradeArtworkUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname.toLowerCase().endsWith('.sndcdn.com')) return null;
    parsed.protocol = 'https:';
    parsed.pathname = parsed.pathname.replace(/-large\.(jpg|jpeg|png)$/i, '-t500x500.$1');
    return parsed.toString();
  } catch {
    return null;
  }
}

export function parseHydratedSoundObject(
  d: Record<string, unknown>
): HydratedSoundCloudTrack {
  const userObj = (d.user && typeof d.user === 'object' ? d.user : {}) as Record<
    string,
    unknown
  >;
  const mediaObj = (d.media && typeof d.media === 'object' ? d.media : {}) as Record<
    string,
    unknown
  >;
  const rawTranscodings = Array.isArray(mediaObj.transcodings)
    ? (mediaObj.transcodings as SoundCloudTranscoding[])
    : [];

  const validTranscodings = rawTranscodings.filter(
    (t) =>
      t &&
      typeof t.url === 'string' &&
      isAllowedSoundCloudEndpoint(t.url) &&
      t.format &&
      typeof t.format.protocol === 'string' &&
      typeof t.format.mime_type === 'string'
  );

  const policy = typeof d.policy === 'string' ? d.policy : 'ALLOW';
  const isPreviewOnly =
    policy === 'SNIP' ||
    (validTranscodings.length > 0 && validTranscodings.every((t) => Boolean(t.snipped)));

  return {
    id: Number(d.id) || 0,
    title: typeof d.title === 'string' && d.title.trim() ? d.title.trim() : 'Morceau sans titre',
    artist:
      typeof userObj.username === 'string' && userObj.username.trim()
        ? userObj.username.trim()
        : 'Artiste SoundCloud',
    durationMs: Number(d.duration) || 0,
    permalinkUrl: typeof d.permalink_url === 'string' ? d.permalink_url : '',
    artworkUrl: upgradeArtworkUrl(
      typeof d.artwork_url === 'string'
        ? d.artwork_url
        : typeof userObj.avatar_url === 'string'
          ? userObj.avatar_url
          : null
    ),
    trackAuthorization:
      typeof d.track_authorization === 'string' ? d.track_authorization : null,
    transcodings: validTranscodings,
    isPreviewOnly,
    policy,
    genre: typeof d.genre === 'string' && d.genre.trim() ? d.genre.trim() : null,
    playbackCount: Number(d.playback_count) || 0,
  };
}

function parseHydrationEntries(
  html: string
): Array<{ hydratable?: string; data?: Record<string, unknown> }> | null {
  const marker = 'window.__sc_hydration = ';
  const startIdx = html.indexOf(marker);
  if (startIdx === -1) return null;

  const jsonStart = startIdx + marker.length;
  const scriptEndIdx = html.indexOf(';</script>', jsonStart);
  if (scriptEndIdx === -1) return null;

  const jsonRaw = html.slice(jsonStart, scriptEndIdx).trim();
  try {
    const entries = JSON.parse(jsonRaw);
    return Array.isArray(entries) ? entries : null;
  } catch {
    return null;
  }
}

export function extractHydrationFromHtml(html: string): HydratedSoundCloudTrack | null {
  const entries = parseHydrationEntries(html);
  if (!entries) return null;

  const soundEntry = entries.find(
    (entry) => entry && entry.hydratable === 'sound' && entry.data
  );
  if (!soundEntry?.data) return null;

  return parseHydratedSoundObject(soundEntry.data);
}

export function extractPlaylistHydrationFromHtml(
  html: string
): HydratedSoundCloudPlaylist | null {
  const entries = parseHydrationEntries(html);
  if (!entries) return null;

  const playlistEntry = entries.find(
    (entry) => entry && entry.hydratable === 'playlist' && entry.data
  );
  if (!playlistEntry?.data) return null;

  const d = playlistEntry.data;
  const userObj = (d.user && typeof d.user === 'object' ? d.user : {}) as Record<
    string,
    unknown
  >;
  const rawTracks = Array.isArray(d.tracks)
    ? (d.tracks as Array<Record<string, unknown>>)
    : [];

  const parsedEntries: HydratedSoundCloudPlaylistEntry[] = [];
  let fallbackArtwork: string | null = null;

  for (const item of rawTracks) {
    if (!item || typeof item !== 'object') continue;
    const id = Number(item.id);
    if (!Number.isInteger(id) || id <= 0) continue;

    if (typeof item.permalink_url === 'string' && item.permalink_url) {
      const hydrated = parseHydratedSoundObject(item);
      if (!fallbackArtwork && hydrated.artworkUrl) {
        fallbackArtwork = hydrated.artworkUrl;
      }
      parsedEntries.push({ id, hydrated });
    } else {
      parsedEntries.push({ id });
    }
  }

  const playlistArtwork =
    upgradeArtworkUrl(
      typeof d.artwork_url === 'string'
        ? d.artwork_url
        : typeof userObj.avatar_url === 'string'
          ? userObj.avatar_url
          : null
    ) ?? fallbackArtwork;

  return {
    id: Number(d.id) || 0,
    title:
      typeof d.title === 'string' && d.title.trim()
        ? d.title.trim()
        : 'Playlist SoundCloud',
    artist:
      typeof userObj.username === 'string' && userObj.username.trim()
        ? userObj.username.trim()
        : 'Créateur SoundCloud',
    permalinkUrl: typeof d.permalink_url === 'string' ? d.permalink_url : '',
    artworkUrl: playlistArtwork,
    trackCount: Number(d.track_count) || parsedEntries.length,
    entries: parsedEntries,
  };
}

export function isExactMp3Mime(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase().split(';')[0].trim();
  return normalized === 'audio/mpeg' || normalized === 'audio/mp3';
}

function getTranscodingPriority(t: SoundCloudTranscoding): number {
  const mime = t.format.mime_type.toLowerCase();
  const preset = (t.preset || '').toLowerCase();
  if (mime === 'audio/mpegurl' || preset.startsWith('abr')) {
    return 90;
  }
  if (t.format.protocol === 'progressive' && isExactMp3Mime(mime)) {
    return 10;
  }
  if (t.format.protocol === 'hls' && isExactMp3Mime(mime)) {
    return 20;
  }
  if (t.format.protocol === 'hls' && mime.includes('mp4') && preset.includes('160')) {
    return 30;
  }
  if (t.format.protocol === 'hls' && mime.includes('opus')) {
    return 40;
  }
  if (t.format.protocol === 'hls' && mime.includes('mp4')) {
    return 50;
  }
  return 60;
}

export function isEncryptedProtocol(protocol: string): boolean {
  return protocol.toLowerCase().includes('encrypted');
}

export function orderTranscodings(
  transcodings: SoundCloudTranscoding[]
): SoundCloudTranscoding[] {
  if (!transcodings.length) return [];
  const unencrypted = transcodings.filter(
    (t) => !isEncryptedProtocol(t.format.protocol)
  );
  if (!unencrypted.length) return [];
  const nonSnipped = unencrypted.filter((t) => !t.snipped);
  const pool = nonSnipped.length > 0 ? nonSnipped : unencrypted;
  return [...pool].sort(
    (a, b) => getTranscodingPriority(a) - getTranscodingPriority(b)
  );
}

export function selectPreferredTranscoding(
  transcodings: SoundCloudTranscoding[]
): SoundCloudTranscoding | null {
  return orderTranscodings(transcodings)[0] ?? null;
}

export function extractScriptAssetUrls(html: string): string[] {
  const regex = /<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/gi;
  const urls: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    if (isAllowedSoundCloudEndpoint(match[1])) {
      urls.push(match[1]);
    }
  }
  return urls;
}

export function formatTelegramCaption(track: {
  title: string;
  artist: string;
  durationMs: number;
  permalinkUrl: string;
  isPreviewOnly?: boolean;
  sourcePlatform?: 'soundcloud' | 'spotify';
}): string {
  const lines = [
    `${track.artist} — ${track.title}`,
    `Durée : ${formatDurationMs(track.durationMs)}`,
  ];
  if (track.sourcePlatform === 'spotify') {
    lines.push('Source : Spotify (audio via SoundCloud)');
  }
  if (track.isPreviewOnly) {
    lines.push('Note : extrait SoundCloud Go+ (30s)');
  }
  if (track.permalinkUrl) {
    lines.push(track.permalinkUrl);
  }
  return lines.join('\n');
}
