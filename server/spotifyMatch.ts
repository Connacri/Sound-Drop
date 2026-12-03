import type { SoundCloudTranscoding } from './soundcloudHydration.ts';

export interface SpotifyTrackMetadata {
  id: string;
  title: string;
  artist: string;
  durationMs: number;
  artworkUrl: string | null;
  permalinkUrl: string;
}

export interface SoundCloudSearchCandidate {
  id: number;
  title: string;
  duration: number;
  permalink_url: string;
  policy?: string;
  user?: {
    username?: string;
  };
  media?: {
    transcodings?: SoundCloudTranscoding[];
  };
}

const ALLOWED_SPOTIFY_ARTWORK_SUFFIXES = ['.scdn.co', '.spotifycdn.com'];

export function isAllowedSpotifyArtworkUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_SPOTIFY_ARTWORK_SUFFIXES.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
    );
  } catch {
    return false;
  }
}

export function extractSpotifyEmbedMetadata(
  html: string,
  trackId: string
): SpotifyTrackMetadata | null {
  const nextDataMatch = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
  );
  if (!nextDataMatch?.[1]) return null;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(nextDataMatch[1]) as Record<string, unknown>;
  } catch {
    return null;
  }

  const props = parsed.props as Record<string, unknown> | undefined;
  const pageProps = props?.pageProps as Record<string, unknown> | undefined;
  const state = pageProps?.state as Record<string, unknown> | undefined;
  const data = state?.data as Record<string, unknown> | undefined;
  const entity = data?.entity as Record<string, unknown> | undefined;
  if (!entity) return null;

  const rawTitle =
    (typeof entity.name === 'string' && entity.name.trim()) ||
    (typeof entity.title === 'string' && entity.title.trim()) ||
    '';
  if (!rawTitle) return null;

  const rawArtists = Array.isArray(entity.artists)
    ? (entity.artists as Array<{ name?: unknown }>)
        .map((a) => (typeof a?.name === 'string' ? a.name.trim() : ''))
        .filter(Boolean)
    : [];
  const artist = rawArtists.length > 0 ? rawArtists.join(', ') : 'Artiste Spotify';

  const durationMs = Number(entity.duration) || 0;

  const visualIdentity = entity.visualIdentity as
    | { image?: Array<{ url?: string }> }
    | undefined;
  const rawCover = visualIdentity?.image?.[0]?.url ?? null;
  const artworkUrl = isAllowedSpotifyArtworkUrl(rawCover) ? rawCover : null;

  return {
    id: trackId,
    title: rawTitle,
    artist,
    durationMs,
    artworkUrl,
    permalinkUrl: `https://open.spotify.com/track/${trackId}`,
  };
}

function normalizeTokens(value: string): string[] {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

const STRONG_MISMATCH_KEYWORDS = [
  'cover',
  'karaoke',
  'tribute',
  'instrumental',
  'nightcore',
  'slowed',
  'sped',
  '8d',
];

const SOFT_VARIANT_KEYWORDS = ['remix', 'acoustic', 'live'];

export function scoreSoundCloudMatch(
  spotify: SpotifyTrackMetadata,
  candidate: SoundCloudSearchCandidate
): number {
  if (!candidate.permalink_url || candidate.policy === 'BLOCK') {
    return -1000;
  }

  const transcodings = candidate.media?.transcodings ?? [];
  if (transcodings.length === 0) {
    return -1000;
  }

  const playable = transcodings.filter(
    (t) =>
      !t.snipped &&
      !(t.format?.protocol || '').toLowerCase().includes('encrypted')
  );
  if (candidate.policy === 'SNIP' || playable.length === 0) {
    return -500;
  }

  let score = 0;

  const spotifyTitleTokens = normalizeTokens(spotify.title);
  const spotifyArtistTokens = normalizeTokens(spotify.artist);
  const scTitleLower = candidate.title.toLowerCase();
  const scCombinedTokens = new Set([
    ...normalizeTokens(candidate.title),
    ...normalizeTokens(candidate.user?.username ?? ''),
  ]);

  let titleMatches = 0;
  for (const token of spotifyTitleTokens) {
    if (scCombinedTokens.has(token)) titleMatches += 1;
  }
  if (spotifyTitleTokens.length > 0) {
    score += Math.round((titleMatches / spotifyTitleTokens.length) * 50);
  }

  let artistMatches = 0;
  for (const token of spotifyArtistTokens) {
    if (scCombinedTokens.has(token)) artistMatches += 1;
  }
  if (spotifyArtistTokens.length > 0) {
    score += Math.round((artistMatches / spotifyArtistTokens.length) * 35);
  }

  const spotifyTitleLower = spotify.title.toLowerCase();
  for (const kw of STRONG_MISMATCH_KEYWORDS) {
    if (scTitleLower.includes(kw) && !spotifyTitleLower.includes(kw)) {
      score -= 60;
    }
  }
  for (const kw of SOFT_VARIANT_KEYWORDS) {
    if (scTitleLower.includes(kw) && !spotifyTitleLower.includes(kw)) {
      score -= 30;
    }
  }

  if (spotify.durationMs > 0 && candidate.duration > 0) {
    const diffMs = Math.abs(candidate.duration - spotify.durationMs);
    if (diffMs <= 4000) score += 25;
    else if (diffMs <= 12000) score += 12;
    else if (diffMs <= 25000) score += 0;
    else score -= 35;
  }

  return score;
}

export function selectBestSoundCloudMatch(
  spotify: SpotifyTrackMetadata,
  candidates: SoundCloudSearchCandidate[]
): SoundCloudSearchCandidate | null {
  let best: SoundCloudSearchCandidate | null = null;
  let bestScore = -100;

  for (const candidate of candidates) {
    const score = scoreSoundCloudMatch(spotify, candidate);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  // Require a minimum positive match quality so completely unrelated tracks are rejected
  if (!best || bestScore < 35) {
    return null;
  }

  return best;
}
