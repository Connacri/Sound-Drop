import {
  parseAndValidateMediaUrl,
  type ValidatedTrackUrl,
} from '../src/lib/soundcloudUrl.ts';
import type { PlaylistTrackItem, ResolvedPlaylist } from '../src/types/bot.ts';
import {
  getPublicSoundCloudClientId,
  resolveSafeSoundCloudRedirects,
} from './soundcloud.ts';
import {
  extractPlaylistHydrationFromHtml,
  orderTranscodings,
  parseHydratedSoundObject,
  type HydratedSoundCloudTrack,
} from './soundcloudHydration.ts';
import { resolveSafeSpotifyRedirects } from './spotify.ts';
import { extractSpotifyPlaylistEmbedMetadata } from './spotifyMatch.ts';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export const MAX_PLAYLIST_ITEMS_FETCH = 100;
export const MAX_ZIP_PLAYLIST_TRACKS = 25;
export const MAX_TELEGRAM_PLAYLIST_TRACKS = 20;

export async function resolveCanonicalMediaUrl(
  rawInput: string
): Promise<ValidatedTrackUrl> {
  const initial = parseAndValidateMediaUrl(rawInput);
  if (!initial.valid) {
    throw new Error(initial.error);
  }

  if (!initial.isShortLink || initial.mediaCategory === 'video') {
    return initial;
  }

  const redirectedUrl =
    initial.platform === 'spotify'
      ? await resolveSafeSpotifyRedirects(initial.url)
      : await resolveSafeSoundCloudRedirects(initial.url);

  const revalidated = parseAndValidateMediaUrl(redirectedUrl);
  if (!revalidated.valid) {
    throw new Error(revalidated.error);
  }
  return revalidated;
}

async function fetchSoundCloudTracksBatch(
  ids: number[]
): Promise<Map<number, HydratedSoundCloudTrack>> {
  const result = new Map<number, HydratedSoundCloudTrack>();
  if (ids.length === 0) return result;

  // Hydrate in chunks of 50 (SoundCloud API limit per request)
  for (let offset = 0; offset < ids.length; offset += 50) {
    const chunk = ids
      .slice(offset, offset + 50)
      .filter((id) => Number.isInteger(id) && id > 0);
    if (chunk.length === 0) continue;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const clientId = await getPublicSoundCloudClientId(attempt > 0);
      const endpoint = new URL('https://api-v2.soundcloud.com/tracks');
      endpoint.searchParams.set('ids', chunk.join(','));
      endpoint.searchParams.set('client_id', clientId);

      const res = await fetch(endpoint.toString(), {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal: AbortSignal.timeout(15000),
      });

      if ((res.status === 401 || res.status === 403) && attempt === 0) {
        continue;
      }
      if (!res.ok) {
        break;
      }

      const data = (await res.json()) as Array<Record<string, unknown>>;
      if (Array.isArray(data)) {
        for (const rawTrack of data) {
          if (!rawTrack || typeof rawTrack !== 'object') continue;
          const parsed = parseHydratedSoundObject(rawTrack);
          if (parsed.id > 0 && parsed.permalinkUrl) {
            result.set(parsed.id, parsed);
          }
        }
      }
      break;
    }
  }

  return result;
}

async function resolveSoundCloudPlaylist(
  playlistUrl: string
): Promise<ResolvedPlaylist> {
  const res = await fetch(playlistUrl, {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      Accept: 'text/html,application/xhtml+xml',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 404) {
    throw new Error('Playlist introuvable sur SoundCloud (supprimée ou privée).');
  }
  if (!res.ok) {
    throw new Error(`SoundCloud a répondu avec le statut ${res.status}.`);
  }

  const html = await res.text();
  const hydrated = extractPlaylistHydrationFromHtml(html);
  if (!hydrated) {
    throw new Error(
      "Impossible de lire le contenu de cette playlist SoundCloud. Vérifiez qu'elle est publique."
    );
  }

  const boundedEntries = hydrated.entries.slice(0, MAX_PLAYLIST_ITEMS_FETCH);
  const missingIds = boundedEntries
    .filter((entry) => !entry.hydrated)
    .map((entry) => entry.id);

  const hydratedById = await fetchSoundCloudTracksBatch(missingIds);
  const tracks: PlaylistTrackItem[] = [];

  for (const entry of boundedEntries) {
    const track = entry.hydrated ?? hydratedById.get(entry.id);
    if (!track || !track.permalinkUrl) continue;

    const unencrypted = orderTranscodings(track.transcodings);
    let downloadable = true;
    let statusNote: string | null = null;

    if (track.policy === 'BLOCK') {
      downloadable = false;
      statusNote = 'Bloqué / privé';
    } else if (track.transcodings.length === 0) {
      downloadable = false;
      statusNote = 'Aucun flux';
    } else if (unencrypted.length === 0) {
      downloadable = false;
      statusNote = 'Protégé DRM';
    } else if (track.isPreviewOnly) {
      statusNote = 'Extrait 30s (Go+)';
    }

    tracks.push({
      index: tracks.length + 1,
      id: String(track.id),
      title: track.title,
      artist: track.artist,
      durationMs: track.durationMs,
      permalinkUrl: track.permalinkUrl,
      artworkUrl: track.artworkUrl ?? hydrated.artworkUrl,
      sourcePlatform: 'soundcloud',
      downloadable,
      statusNote,
    });
  }

  if (tracks.length === 0) {
    throw new Error('Cette playlist SoundCloud ne contient aucun morceau accessible.');
  }

  return {
    id: String(hydrated.id || Date.now()),
    title: hydrated.title,
    artist: hydrated.artist,
    permalinkUrl: hydrated.permalinkUrl || playlistUrl,
    artworkUrl: hydrated.artworkUrl,
    trackCount: hydrated.trackCount || tracks.length,
    sourcePlatform: 'soundcloud',
    resourceType: 'playlist',
    tracks,
    truncated: hydrated.entries.length > MAX_PLAYLIST_ITEMS_FETCH,
  };
}

async function resolveSpotifyPlaylist(
  resourceType: 'playlist' | 'album',
  resourceId: string
): Promise<ResolvedPlaylist> {
  const embedUrl = `https://open.spotify.com/embed/${resourceType}/${resourceId}`;
  const res = await fetch(embedUrl, {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 404) {
    throw new Error(
      resourceType === 'album'
        ? 'Album Spotify introuvable ou privé.'
        : 'Playlist Spotify introuvable ou privée.'
    );
  }
  if (!res.ok) {
    throw new Error(`Spotify a répondu avec le statut ${res.status}.`);
  }

  const html = await res.text();
  const parsed = extractSpotifyPlaylistEmbedMetadata(html, resourceType, resourceId);
  if (!parsed || parsed.tracks.length === 0) {
    throw new Error(
      'Impossible de lire les morceaux de cette playlist Spotify (vérifiez qu’elle est publique).'
    );
  }

  const bounded = parsed.tracks.slice(0, MAX_PLAYLIST_ITEMS_FETCH);
  const tracks: PlaylistTrackItem[] = bounded.map((t, idx) => ({
    index: idx + 1,
    id: t.id,
    title: t.title,
    artist: t.artist,
    durationMs: t.durationMs,
    permalinkUrl: t.permalinkUrl,
    artworkUrl: t.artworkUrl ?? parsed.artworkUrl,
    sourcePlatform: 'spotify',
    downloadable: true,
    statusNote: null,
  }));

  return {
    id: parsed.id,
    title: parsed.title,
    artist: parsed.artist,
    permalinkUrl: parsed.permalinkUrl,
    artworkUrl: parsed.artworkUrl,
    trackCount: parsed.tracks.length,
    sourcePlatform: 'spotify',
    resourceType,
    tracks,
    truncated: parsed.tracks.length > MAX_PLAYLIST_ITEMS_FETCH,
  };
}

export async function resolvePlaylistAnyPlatform(
  rawInput: string
): Promise<ResolvedPlaylist> {
  const canonical = await resolveCanonicalMediaUrl(rawInput);
  if (!canonical.isPlaylist) {
    throw new Error('Ce lien pointe vers un morceau individuel et non vers une playlist.');
  }

  if (canonical.platform === 'spotify') {
    const resourceType =
      canonical.spotifyResourceType === 'album' ? 'album' : 'playlist';
    if (!canonical.spotifyId) {
      throw new Error('Identifiant de playlist Spotify manquant.');
    }
    return resolveSpotifyPlaylist(resourceType, canonical.spotifyId);
  }

  return resolveSoundCloudPlaylist(canonical.url);
}
