import { parseAndValidateTrackUrl } from '../src/lib/soundcloudUrl.ts';
import type { ResolvedPlaylist, ResolvedVideo } from '../src/types/bot.ts';
import {
  resolveCanonicalMediaUrl,
  resolvePlaylistAnyPlatform,
} from './playlistService.ts';
import {
  downloadSoundCloudMp3,
  resolveSoundCloudTrack,
  type DownloadedTrackResult,
  type ResolvedTrackMetadata,
} from './soundcloud.ts';
import { resolveSpotifyToSoundCloud } from './spotify.ts';
import { resolveVideoMetadata } from './videoService.ts';

export type ResolvedMediaResult =
  | { kind: 'track'; track: ResolvedTrackMetadata }
  | { kind: 'playlist'; playlist: ResolvedPlaylist }
  | { kind: 'video'; video: ResolvedVideo };

export async function resolveTrackAnyPlatform(
  rawInput: string
): Promise<ResolvedTrackMetadata> {
  const validated = parseAndValidateTrackUrl(rawInput);
  if (!validated.valid) {
    throw new Error(validated.error);
  }

  if (validated.platform === 'spotify') {
    const { spotify, matchedSoundCloudUrl } = await resolveSpotifyToSoundCloud(
      validated.url
    );
    const scTrack = await resolveSoundCloudTrack(matchedSoundCloudUrl);
    return {
      ...scTrack,
      title: spotify.title,
      artist: spotify.artist,
      durationMs: spotify.durationMs || scTrack.durationMs,
      artworkUrl: spotify.artworkUrl ?? scTrack.artworkUrl,
      permalinkUrl: spotify.permalinkUrl,
      sourcePlatform: 'spotify',
    };
  }

  return resolveSoundCloudTrack(validated.url);
}

export async function resolveMediaAnyPlatform(
  rawInput: string
): Promise<ResolvedMediaResult> {
  const canonical = await resolveCanonicalMediaUrl(rawInput);
  if (canonical.mediaCategory === 'video') {
    const video = await resolveVideoMetadata(canonical.url);
    return { kind: 'video', video };
  }
  if (canonical.isPlaylist) {
    const playlist = await resolvePlaylistAnyPlatform(canonical.url);
    return { kind: 'playlist', playlist };
  }
  const track = await resolveTrackAnyPlatform(canonical.url);
  return { kind: 'track', track };
}

export async function downloadTrackMp3AnyPlatform(
  rawInput: string
): Promise<DownloadedTrackResult> {
  const validated = parseAndValidateTrackUrl(rawInput);
  if (!validated.valid) {
    throw new Error(validated.error);
  }

  if (validated.platform === 'spotify') {
    const { spotify, matchedSoundCloudUrl } = await resolveSpotifyToSoundCloud(
      validated.url
    );
    return downloadSoundCloudMp3(matchedSoundCloudUrl, {
      title: spotify.title,
      artist: spotify.artist,
      durationMs: spotify.durationMs,
      artworkUrl: spotify.artworkUrl,
      permalinkUrl: spotify.permalinkUrl,
      sourcePlatform: 'spotify',
    });
  }

  return downloadSoundCloudMp3(validated.url);
}
