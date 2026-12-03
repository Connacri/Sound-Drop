import { parseAndValidateTrackUrl } from '../src/lib/soundcloudUrl.ts';
import {
  downloadSoundCloudMp3,
  resolveSoundCloudTrack,
  type DownloadedTrackResult,
  type ResolvedTrackMetadata,
} from './soundcloud.ts';
import { resolveSpotifyToSoundCloud } from './spotify.ts';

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
