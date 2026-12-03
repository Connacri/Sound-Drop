import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  parseAndValidateSoundCloudUrl,
  sanitizeDownloadFilename,
} from '../src/lib/soundcloudUrl.ts';
import {
  extractHydrationFromHtml,
  extractScriptAssetUrls,
  isAllowedSoundCloudEndpoint,
  isExactMp3Mime,
  orderTranscodings,
  selectPreferredTranscoding,
  type HydratedSoundCloudTrack,
  type SoundCloudTranscoding,
} from './soundcloudHydration.ts';
import { isAllowedSpotifyArtworkUrl } from './spotifyMatch.ts';

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = process.env.FFMPEG_PATH?.trim() || 'ffmpeg';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const ALLOWED_REDIRECT_HOSTS = new Set([
  'soundcloud.com',
  'www.soundcloud.com',
  'm.soundcloud.com',
  'on.soundcloud.com',
]);

const MAX_DOWNLOAD_BYTES = 60 * 1024 * 1024;
export const TELEGRAM_MAX_AUDIO_BYTES = 49 * 1024 * 1024;

let cachedClientId: { value: string; expiresAt: number } | null = null;

export interface ResolvedTrackMetadata {
  id: number;
  title: string;
  artist: string;
  durationMs: number;
  permalinkUrl: string;
  artworkUrl: string | null;
  genre: string | null;
  playbackCount: number;
  isPreviewOnly: boolean;
  formatLabel: string;
  sourcePlatform: 'soundcloud' | 'spotify';
}

export interface TrackMetadataOverride {
  title?: string;
  artist?: string;
  durationMs?: number;
  artworkUrl?: string | null;
  permalinkUrl?: string;
  sourcePlatform?: 'soundcloud' | 'spotify';
}

export interface DownloadedTrackResult {
  track: ResolvedTrackMetadata;
  buffer: Buffer;
  sizeBytes: number;
  filename: string;
  mimeType: 'audio/mpeg';
  telegramSizeOk: boolean;
}

export async function resolveSafeSoundCloudRedirects(initialUrl: string): Promise<string> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < 4; hop += 1) {
    const parsed = new URL(currentUrl);
    if (!ALLOWED_REDIRECT_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new Error('Redirection non autorisée hors de soundcloud.com.');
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
        throw new Error('Lien court SoundCloud invalide (redirection vide).');
      }
      const nextUrl = new URL(location, currentUrl);
      if (
        (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') ||
        !ALLOWED_REDIRECT_HOSTS.has(nextUrl.hostname.toLowerCase())
      ) {
        throw new Error('Redirection bloquée vers un domaine non autorisé.');
      }
      nextUrl.protocol = 'https:';
      currentUrl = nextUrl.toString();
      continue;
    }

    return currentUrl;
  }

  throw new Error('Trop de redirections lors de la résolution du lien court.');
}

async function fetchSoundCloudClientId(html: string, forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedClientId && cachedClientId.expiresAt > Date.now()) {
    return cachedClientId.value;
  }

  const scriptUrls = extractScriptAssetUrls(html);
  // SoundCloud typically stores the client_id in one of the last app bundles
  const candidates = [...scriptUrls].reverse().slice(0, 6);

  for (const scriptUrl of candidates) {
    if (!isAllowedSoundCloudEndpoint(scriptUrl)) continue;
    try {
      const res = await fetch(scriptUrl, {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const jsText = await res.text();
      const match = jsText.match(/client_id\s*:\s*"([a-zA-Z0-9]{20,40})"/);
      if (match?.[1]) {
        cachedClientId = {
          value: match[1],
          expiresAt: Date.now() + 30 * 60 * 1000,
        };
        return match[1];
      }
    } catch {
      // Try next bundle
    }
  }

  throw new Error(
    "Impossible d'obtenir un identifiant de session SoundCloud public pour lire le flux audio."
  );
}

export async function getPublicSoundCloudClientId(
  forceRefresh = false
): Promise<string> {
  if (!forceRefresh && cachedClientId && cachedClientId.expiresAt > Date.now()) {
    return cachedClientId.value;
  }

  const res = await fetch('https://soundcloud.com', {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error('Impossible de joindre SoundCloud pour initialiser la recherche.');
  }
  const html = await res.text();
  return fetchSoundCloudClientId(html, forceRefresh);
}

async function fetchTrackPageAndHydrate(rawInput: string): Promise<{
  hydrated: HydratedSoundCloudTrack;
  html: string;
}> {
  const validated = parseAndValidateSoundCloudUrl(rawInput);
  if (!validated.valid) {
    throw new Error(validated.error);
  }

  let targetUrl = validated.url;
  if (validated.isShortLink) {
    targetUrl = await resolveSafeSoundCloudRedirects(validated.url);
    const revalidated = parseAndValidateSoundCloudUrl(targetUrl);
    if (!revalidated.valid) {
      throw new Error(revalidated.error);
    }
    targetUrl = revalidated.url;
  }

  const pageRes = await fetch(targetUrl, {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      Accept: 'text/html,application/xhtml+xml',
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  });

  if (pageRes.status === 404) {
    throw new Error('Morceau introuvable sur SoundCloud (lien supprimé ou privé).');
  }
  if (!pageRes.ok) {
    throw new Error(`SoundCloud a répondu avec le statut ${pageRes.status}.`);
  }

  const html = await pageRes.text();
  const hydrated = extractHydrationFromHtml(html);

  if (!hydrated) {
    throw new Error(
      "Impossible d'extraire les métadonnées de ce lien. Vérifiez qu'il s'agit bien d'un morceau public SoundCloud."
    );
  }

  if (hydrated.policy === 'BLOCK') {
    throw new Error(
      "Ce morceau est bloqué dans cette région ou réservé à un accès privé."
    );
  }

  if (!hydrated.transcodings.length) {
    throw new Error(
      'Aucun flux audio téléchargeable trouvé pour ce morceau.'
    );
  }

  if (orderTranscodings(hydrated.transcodings).length === 0) {
    throw new Error(
      'Ce morceau est protégé par chiffrement DRM sur SoundCloud et ne peut pas être téléchargé.'
    );
  }

  return { hydrated, html };
}

function toResolvedMetadata(
  hydrated: HydratedSoundCloudTrack,
  transcoding: SoundCloudTranscoding | null
): ResolvedTrackMetadata {
  const formatLabel =
    transcoding?.format.protocol === 'progressive'
      ? 'MP3 direct (128 kbps)'
      : transcoding && isExactMp3Mime(transcoding.format.mime_type)
        ? 'MP3 HLS'
        : 'MP3 (converti 192 kbps)';

  return {
    id: hydrated.id,
    title: hydrated.title,
    artist: hydrated.artist,
    durationMs: hydrated.durationMs,
    permalinkUrl: hydrated.permalinkUrl,
    artworkUrl: hydrated.artworkUrl,
    genre: hydrated.genre,
    playbackCount: hydrated.playbackCount,
    isPreviewOnly: hydrated.isPreviewOnly,
    formatLabel,
    sourcePlatform: 'soundcloud',
  };
}

export async function resolveSoundCloudTrack(
  rawInput: string
): Promise<ResolvedTrackMetadata> {
  const { hydrated } = await fetchTrackPageAndHydrate(rawInput);
  const preferred = selectPreferredTranscoding(hydrated.transcodings);
  return toResolvedMetadata(hydrated, preferred);
}

async function resolveStreamUrlForTranscodings(
  transcodings: SoundCloudTranscoding[],
  trackAuthorization: string | null,
  html: string
): Promise<{ transcoding: SoundCloudTranscoding; streamUrl: string }> {
  let lastErrorMessage = 'Aucun flux audio disponible.';

  for (const transcoding of transcodings) {
    if (!isAllowedSoundCloudEndpoint(transcoding.url)) {
      continue;
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const clientId = await fetchSoundCloudClientId(html, attempt > 0);
      const endpoint = new URL(transcoding.url);
      endpoint.searchParams.set('client_id', clientId);
      if (trackAuthorization) {
        endpoint.searchParams.set('track_authorization', trackAuthorization);
      }

      const res = await fetch(endpoint.toString(), {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal: AbortSignal.timeout(12000),
      });

      if ((res.status === 401 || res.status === 403) && attempt === 0) {
        continue;
      }

      if (!res.ok) {
        lastErrorMessage = `Erreur lors de la résolution du flux audio (${res.status}).`;
        break;
      }

      const data = (await res.json()) as { url?: string };
      if (!data.url || !isAllowedSoundCloudEndpoint(data.url)) {
        lastErrorMessage = 'URL de flux audio SoundCloud invalide ou non autorisée.';
        break;
      }

      return { transcoding, streamUrl: data.url };
    }
  }

  throw new Error(lastErrorMessage);
}

async function fetchBoundedBuffer(url: string, maxBytes: number): Promise<Buffer> {
  if (!isAllowedSoundCloudEndpoint(url)) {
    throw new Error('Source média bloquée par la politique de sécurité.');
  }

  const res = await fetch(url, {
    headers: { 'User-Agent': BROWSER_USER_AGENT },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    throw new Error(`Échec du téléchargement audio (${res.status}).`);
  }

  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader && Number(contentLengthHeader) > maxBytes) {
    throw new Error(
      'Ce fichier audio dépasse la limite de taille maximale autorisée (60 Mo).'
    );
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength > maxBytes) {
    throw new Error(
      'Ce fichier audio dépasse la limite de taille maximale autorisée (60 Mo).'
    );
  }

  return Buffer.from(arrayBuffer);
}

async function fetchArtworkBuffer(artworkUrl: string | null): Promise<Buffer | null> {
  if (
    !artworkUrl ||
    (!isAllowedSoundCloudEndpoint(artworkUrl) &&
      !isAllowedSpotifyArtworkUrl(artworkUrl))
  ) {
    return null;
  }
  try {
    const res = await fetch(artworkUrl, {
      headers: { 'User-Agent': BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    if (arr.byteLength === 0 || arr.byteLength > 5 * 1024 * 1024) return null;
    return Buffer.from(arr);
  } catch {
    return null;
  }
}

export async function downloadSoundCloudMp3(
  rawInput: string,
  metadataOverride?: TrackMetadataOverride
): Promise<DownloadedTrackResult> {
  const { hydrated, html } = await fetchTrackPageAndHydrate(rawInput);
  const ordered = orderTranscodings(hydrated.transcodings);
  if (!ordered.length) {
    throw new Error('Aucun format audio compatible disponible pour ce morceau.');
  }

  const { transcoding, streamUrl } = await resolveStreamUrlForTranscodings(
    ordered,
    hydrated.trackAuthorization,
    html
  );
  const baseTrack = toResolvedMetadata(hydrated, transcoding);
  const track: ResolvedTrackMetadata = {
    ...baseTrack,
    title: metadataOverride?.title || baseTrack.title,
    artist: metadataOverride?.artist || baseTrack.artist,
    durationMs: metadataOverride?.durationMs || baseTrack.durationMs,
    artworkUrl:
      metadataOverride?.artworkUrl !== undefined
        ? metadataOverride.artworkUrl ?? baseTrack.artworkUrl
        : baseTrack.artworkUrl,
    permalinkUrl: metadataOverride?.permalinkUrl || baseTrack.permalinkUrl,
    sourcePlatform: metadataOverride?.sourcePlatform || 'soundcloud',
  };
  const filename = sanitizeDownloadFilename(track.artist, track.title);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sounddrop-'));
  try {
    const outputPath = path.join(tmpDir, 'output.mp3');
    const coverBuffer =
      (await fetchArtworkBuffer(track.artworkUrl)) ??
      (track.artworkUrl !== baseTrack.artworkUrl
        ? await fetchArtworkBuffer(baseTrack.artworkUrl)
        : null);
    const coverPath = path.join(tmpDir, 'cover.jpg');
    let hasCover = false;
    if (coverBuffer) {
      await fs.writeFile(coverPath, coverBuffer);
      hasCover = true;
    }

    if (transcoding.format.protocol === 'progressive') {
      const rawAudio = await fetchBoundedBuffer(streamUrl, MAX_DOWNLOAD_BYTES);
      const inputPath = path.join(tmpDir, 'input.mp3');
      await fs.writeFile(inputPath, rawAudio);

      try {
        const ffmpegArgs = hasCover
          ? [
              '-y',
              '-i',
              inputPath,
              '-i',
              coverPath,
              '-map',
              '0:a',
              '-map',
              '1:v',
              '-c:a',
              'copy',
              '-c:v',
              'mjpeg',
              '-id3v2_version',
              '3',
              '-metadata',
              `title=${track.title}`,
              '-metadata',
              `artist=${track.artist}`,
              '-metadata:s:v',
              'title=Album cover',
              '-metadata:s:v',
              'comment=Cover (front)',
              outputPath,
            ]
          : [
              '-y',
              '-i',
              inputPath,
              '-c:a',
              'copy',
              '-id3v2_version',
              '3',
              '-metadata',
              `title=${track.title}`,
              '-metadata',
              `artist=${track.artist}`,
              outputPath,
            ];

        await execFileAsync(FFMPEG_BIN, ffmpegArgs, { timeout: 45000 });
        const finalBuffer = await fs.readFile(outputPath);
        return {
          track,
          buffer: finalBuffer,
          sizeBytes: finalBuffer.byteLength,
          filename,
          mimeType: 'audio/mpeg',
          telegramSizeOk: finalBuffer.byteLength <= TELEGRAM_MAX_AUDIO_BYTES,
        };
      } catch {
        // Fallback to raw progressive MP3 if ffmpeg metadata remux fails
        return {
          track,
          buffer: rawAudio,
          sizeBytes: rawAudio.byteLength,
          filename,
          mimeType: 'audio/mpeg',
          telegramSizeOk: rawAudio.byteLength <= TELEGRAM_MAX_AUDIO_BYTES,
        };
      }
    } else {
      // HLS stream -> convert/remux via ffmpeg
      const isMp3Hls = isExactMp3Mime(transcoding.format.mime_type);
      const ffmpegArgs = [
        '-y',
        '-protocol_whitelist',
        'file,http,https,tcp,tls,crypto',
        '-i',
        streamUrl,
        ...(hasCover ? ['-i', coverPath] : []),
        '-map',
        '0:a',
        ...(hasCover ? ['-map', '1:v', '-c:v', 'mjpeg'] : []),
        '-c:a',
        isMp3Hls ? 'copy' : 'libmp3lame',
        ...(isMp3Hls ? [] : ['-b:a', '192k']),
        '-id3v2_version',
        '3',
        '-metadata',
        `title=${track.title}`,
        '-metadata',
        `artist=${track.artist}`,
        outputPath,
      ];

      await execFileAsync(FFMPEG_BIN, ffmpegArgs, { timeout: 90000 });
      const finalBuffer = await fs.readFile(outputPath);
      if (finalBuffer.byteLength > MAX_DOWNLOAD_BYTES) {
        throw new Error(
          'Ce fichier audio dépasse la limite de taille maximale autorisée (60 Mo).'
        );
      }

      return {
        track,
        buffer: finalBuffer,
        sizeBytes: finalBuffer.byteLength,
        filename,
        mimeType: 'audio/mpeg',
        telegramSizeOk: finalBuffer.byteLength <= TELEGRAM_MAX_AUDIO_BYTES,
      };
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
