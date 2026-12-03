import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSpotifyEmbedMetadata,
  extractSpotifyPlaylistEmbedMetadata,
  isAllowedSpotifyArtworkUrl,
  selectBestSoundCloudMatch,
  type SoundCloudSearchCandidate,
  type SpotifyTrackMetadata,
} from './spotifyMatch.ts';

test('extractSpotifyEmbedMetadata parses __NEXT_DATA__ track payload cleanly', () => {
  const payload = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name: 'Never Gonna Give You Up',
              artists: [{ name: 'Rick Astley' }],
              duration: 213573,
              visualIdentity: {
                image: [
                  {
                    url: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02baf89eb11ec7c657805d2da0',
                  },
                ],
              },
            },
          },
        },
      },
    },
  };

  const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script></body></html>`;
  const parsed = extractSpotifyEmbedMetadata(html, '4cOdK2wGLETKBW3PvgPWqT');

  assert.ok(parsed);
  assert.equal(parsed.title, 'Never Gonna Give You Up');
  assert.equal(parsed.artist, 'Rick Astley');
  assert.equal(parsed.durationMs, 213573);
  assert.equal(
    parsed.artworkUrl,
    'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02baf89eb11ec7c657805d2da0'
  );
});

test('isAllowedSpotifyArtworkUrl only allows HTTPS scdn.co and spotifycdn.com', () => {
  assert.equal(
    isAllowedSpotifyArtworkUrl('https://i.scdn.co/image/ab67616d00001e02123'),
    true
  );
  assert.equal(
    isAllowedSpotifyArtworkUrl('https://image-cdn-ak.spotifycdn.com/image/123'),
    true
  );
  assert.equal(isAllowedSpotifyArtworkUrl('http://i.scdn.co/image/123'), false);
  assert.equal(isAllowedSpotifyArtworkUrl('https://evil.com/cover.jpg'), false);
});

test('selectBestSoundCloudMatch picks full original over snipped previews and remixes', () => {
  const spotify: SpotifyTrackMetadata = {
    id: '4cOdK2wGLETKBW3PvgPWqT',
    title: 'Never Gonna Give You Up',
    artist: 'Rick Astley',
    durationMs: 213573,
    artworkUrl: null,
    permalinkUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
  };

  const candidates: SoundCloudSearchCandidate[] = [
    {
      id: 1,
      title: 'Never Gonna Give You Up',
      duration: 30000,
      policy: 'SNIP',
      permalink_url: 'https://soundcloud.com/rick/snip',
      user: { username: 'Rick Astley' },
      media: {
        transcodings: [
          {
            url: 'https://api-v2.soundcloud.com/media/1',
            snipped: true,
            format: { protocol: 'hls', mime_type: 'audio/mpeg' },
          },
        ],
      },
    },
    {
      id: 2,
      title: 'Never Gonna Give You Up (Club Remix)',
      duration: 340000,
      policy: 'ALLOW',
      permalink_url: 'https://soundcloud.com/dj/remix',
      user: { username: 'DJ Test' },
      media: {
        transcodings: [
          {
            url: 'https://api-v2.soundcloud.com/media/2',
            snipped: false,
            format: { protocol: 'hls', mime_type: 'audio/mpeg' },
          },
        ],
      },
    },
    {
      id: 3,
      title: 'Never Gonna Give You Up',
      duration: 213619,
      policy: 'MONETIZE',
      permalink_url: 'https://soundcloud.com/rick-astley-official/never-gonna-give-you-up',
      user: { username: 'Rick Astley' },
      media: {
        transcodings: [
          {
            url: 'https://api-v2.soundcloud.com/media/3',
            snipped: false,
            format: { protocol: 'hls', mime_type: 'audio/mpeg' },
          },
        ],
      },
    },
  ];

  const best = selectBestSoundCloudMatch(spotify, candidates);
  assert.ok(best);
  assert.equal(best.id, 3);
});

test('selectBestSoundCloudMatch returns null when only DRM-encrypted or cover tracks exist', () => {
  const spotify: SpotifyTrackMetadata = {
    id: '4cOdK2wGLETKBW3PvgPWqT',
    title: 'Never Gonna Give You Up',
    artist: 'Rick Astley',
    durationMs: 213573,
    artworkUrl: null,
    permalinkUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
  };

  const candidates: SoundCloudSearchCandidate[] = [
    {
      id: 10,
      title: 'Never Gonna Give You Up',
      duration: 213619,
      policy: 'MONETIZE',
      permalink_url: 'https://soundcloud.com/rick/drm',
      user: { username: 'Rick Astley' },
      media: {
        transcodings: [
          {
            url: 'https://api-v2.soundcloud.com/media/10',
            snipped: false,
            format: { protocol: 'cbc-encrypted-hls', mime_type: 'audio/mp4' },
          },
        ],
      },
    },
    {
      id: 11,
      title: 'Never Gonna Give You Up (Acoustic Cover)',
      duration: 210000,
      policy: 'ALLOW',
      permalink_url: 'https://soundcloud.com/someone/cover',
      user: { username: 'Someone' },
      media: {
        transcodings: [
          {
            url: 'https://api-v2.soundcloud.com/media/11',
            snipped: false,
            format: { protocol: 'hls', mime_type: 'audio/mpeg' },
          },
        ],
      },
    },
  ];

  assert.equal(selectBestSoundCloudMatch(spotify, candidates), null);
});

test('extractSpotifyPlaylistEmbedMetadata parses playlist tracks and picks largest allowed artwork', () => {
  const payload = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              title: 'Electro Essentials',
              subtitle: 'Curator',
              visualIdentity: {
                image: [
                  { url: 'https://image-cdn-fa.spotifycdn.com/image/small', maxWidth: 64 },
                  { url: 'https://image-cdn-fa.spotifycdn.com/image/large', maxWidth: 300 },
                ],
              },
              trackList: [
                {
                  uri: 'spotify:track:2aJDlirz6v2a4HREki98cP',
                  title: 'Glue',
                  subtitle: 'Bicep',
                  duration: 269149,
                },
                {
                  uri: 'spotify:episode:1234567890abcdef123456',
                  title: 'Podcast Skip',
                  subtitle: 'Host',
                  duration: 60000,
                },
              ],
            },
          },
        },
      },
    },
  };
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script>`;
  const parsed = extractSpotifyPlaylistEmbedMetadata(
    html,
    'playlist',
    '37i9dQZF1DXcBWIGoYBM5M'
  );
  assert.ok(parsed);
  assert.equal(parsed.title, 'Electro Essentials');
  assert.equal(parsed.artist, 'Curator');
  assert.equal(parsed.artworkUrl, 'https://image-cdn-fa.spotifycdn.com/image/large');
  assert.equal(parsed.tracks.length, 1);
  assert.equal(parsed.tracks[0]?.title, 'Glue');
  assert.equal(parsed.tracks[0]?.artist, 'Bicep');
  assert.equal(
    parsed.tracks[0]?.permalinkUrl,
    'https://open.spotify.com/track/2aJDlirz6v2a4HREki98cP'
  );
});
