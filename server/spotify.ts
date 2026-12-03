import { parseAndValidateTrackUrl } from '../src/lib/soundcloudUrl.ts';
import { getPublicSoundCloudClientId } from './soundcloud.ts';
import {
  extractSpotifyEmbedMetadata,
  selectBestSoundCloudMatch,
  type SoundCloudSearchCandidate,
  type SpotifyTrackMetadata,
} from './spotifyMatch.ts';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const ALLOWED_SPOTIFY_REDIRECT_HOSTS = new Set([
  'open.spotify.com',
  'play.spotify.com',
  'spotify.link',
]);

export async function resolveSafeSpotifyRedirects(initialUrl: string): Promise<string> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < 4; hop += 1) {
    const parsed = new URL(currentUrl);
    if (!ALLOWED_SPOTIFY_REDIRECT_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new Error('Redirection Spotify non autorisée.');
    }

    const res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(12000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('Lien court Spotify invalide.');
      }
      const nextUrl = new URL(location, currentUrl);
      if (
        (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') ||
        !ALLOWED_SPOTIFY_REDIRECT_HOSTS.has(nextUrl.hostname.toLowerCase())
      ) {
        throw new Error('Redirection bloquée hors de Spotify.');
      }
      nextUrl.protocol = 'https:';
      currentUrl = nextUrl.toString();
      continue;
    }

    return currentUrl;
  }

  throw new Error('Trop de redirections pour le lien court Spotify.');
}

export async function fetchSpotifyTrackMetadata(
  rawInput: string
): Promise<SpotifyTrackMetadata> {
  const validated = parseAndValidateTrackUrl(rawInput);
  if (!validated.valid || validated.platform !== 'spotify') {
    throw new Error(
      validated.valid
        ? 'Ce lien n’est pas un lien Spotify.'
        : validated.error
    );
  }

  let trackId = validated.spotifyTrackId;
  if (validated.isShortLink || !trackId) {
    const resolvedUrl = await resolveSafeSpotifyRedirects(validated.url);
    const revalidated = parseAndValidateTrackUrl(resolvedUrl);
    if (!revalidated.valid || revalidated.platform !== 'spotify' || !revalidated.spotifyTrackId) {
      throw new Error(
        revalidated.valid
          ? 'Ce lien court Spotify ne pointe pas vers un morceau individuel.'
          : revalidated.error
      );
    }
    trackId = revalidated.spotifyTrackId;
  }

  const embedUrl = `https://open.spotify.com/embed/track/${trackId}`;
  const res = await fetch(embedUrl, {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(12000),
  });

  if (res.status === 404) {
    throw new Error('Morceau Spotify introuvable ou indisponible.');
  }
  if (!res.ok) {
    throw new Error(`Spotify a répondu avec le statut ${res.status}.`);
  }

  const html = await res.text();
  const metadata = extractSpotifyEmbedMetadata(html, trackId);
  if (!metadata) {
    throw new Error(
      'Impossible de lire les informations de ce morceau Spotify.'
    );
  }

  return metadata;
}

export async function resolveSpotifyToSoundCloud(rawInput: string): Promise<{
  spotify: SpotifyTrackMetadata;
  matchedSoundCloudUrl: string;
}> {
  const spotify = await fetchSpotifyTrackMetadata(rawInput);
  const query = `${spotify.artist} ${spotify.title}`.trim();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const clientId = await getPublicSoundCloudClientId(attempt > 0);
    const searchUrl = new URL('https://api-v2.soundcloud.com/search/tracks');
    searchUrl.searchParams.set('q', query);
    searchUrl.searchParams.set('client_id', clientId);
    searchUrl.searchParams.set('limit', '12');

    const res = await fetch(searchUrl.toString(), {
      headers: { 'User-Agent': BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(12000),
    });

    if ((res.status === 401 || res.status === 403) && attempt === 0) {
      continue;
    }

    if (!res.ok) {
      throw new Error(`Erreur lors de la recherche audio (${res.status}).`);
    }

    const data = (await res.json()) as {
      collection?: SoundCloudSearchCandidate[];
    };
    const candidates = Array.isArray(data.collection) ? data.collection : [];
    const best = selectBestSoundCloudMatch(spotify, candidates);

    if (!best?.permalink_url) {
      throw new Error(
        `Aucune piste audio complète correspondante trouvée sur SoundCloud pour « ${spotify.artist} — ${spotify.title} ».`
      );
    }

    return {
      spotify,
      matchedSoundCloudUrl: best.permalink_url,
    };
  }

  throw new Error('Échec de la recherche audio pour ce lien Spotify.');
}
