import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractHydrationFromHtml,
  extractPlaylistHydrationFromHtml,
  extractScriptAssetUrls,
  formatTelegramCaption,
  isAllowedSoundCloudEndpoint,
  isExactMp3Mime,
  orderTranscodings,
  selectPreferredTranscoding,
  upgradeArtworkUrl,
} from './soundcloudHydration.ts';

test('extractHydrationFromHtml parses window.__sc_hydration sound object cleanly', () => {
  const samplePayload = [
    { hydratable: 'anonymousId', data: { id: 'abc' } },
    {
      hydratable: 'sound',
      data: {
        id: 123456,
        title: 'Flickermood',
        duration: 214000,
        permalink_url: 'https://soundcloud.com/forss/flickermood',
        artwork_url: 'https://i1.sndcdn.com/artworks-0001-large.jpg',
        track_authorization: 'auth-token-1',
        policy: 'ALLOW',
        genre: 'Electronic',
        playback_count: 9000,
        user: { username: 'Forss' },
        media: {
          transcodings: [
            {
              url: 'https://api-v2.soundcloud.com/media/soundcloud:tracks:123/hls-opus/stream/hls',
              format: { protocol: 'hls', mime_type: 'audio/ogg; codecs="opus"' },
            },
            {
              url: 'https://api-v2.soundcloud.com/media/soundcloud:tracks:123/prog-mp3/stream/progressive',
              format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
            },
          ],
        },
      },
    },
  ];

  const html = `<html><head></head><body><script>window.__sc_hydration = ${JSON.stringify(samplePayload)};</script></body></html>`;
  const parsed = extractHydrationFromHtml(html);

  assert.ok(parsed);
  assert.equal(parsed.id, 123456);
  assert.equal(parsed.title, 'Flickermood');
  assert.equal(parsed.artist, 'Forss');
  assert.equal(parsed.artworkUrl, 'https://i1.sndcdn.com/artworks-0001-t500x500.jpg');
  assert.equal(parsed.isPreviewOnly, false);
  assert.equal(parsed.transcodings.length, 2);
});

test('selectPreferredTranscoding prioritizes progressive MP3 over HLS MP3, AAC 160, and deprioritizes abr/mpegurl', () => {
  const ordered = orderTranscodings([
    {
      url: 'https://api-v2.soundcloud.com/media/0/stream/hls',
      preset: 'abr_sq',
      format: { protocol: 'hls', mime_type: 'audio/mpegurl' },
    },
    {
      url: 'https://api-v2.soundcloud.com/media/1/stream/hls',
      preset: 'aac_160k',
      format: { protocol: 'hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
    },
    {
      url: 'https://api-v2.soundcloud.com/media/2/stream/hls',
      format: { protocol: 'hls', mime_type: 'audio/mpeg' },
    },
    {
      url: 'https://api-v2.soundcloud.com/media/3/stream/progressive',
      format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
    },
  ]);

  assert.equal(ordered[0]?.format.protocol, 'progressive');
  assert.equal(ordered[ordered.length - 1]?.preset, 'abr_sq');
  assert.equal(selectPreferredTranscoding(ordered)?.format.protocol, 'progressive');
  assert.equal(isExactMp3Mime('audio/mpegurl'), false);
  assert.equal(isExactMp3Mime('audio/mpeg'), true);
});

test('isAllowedSoundCloudEndpoint allows .soundcloud.cloud and blocks non-SoundCloud or non-HTTPS URLs', () => {
  assert.equal(isAllowedSoundCloudEndpoint('https://api-v2.soundcloud.com/media/123'), true);
  assert.equal(isAllowedSoundCloudEndpoint('https://cf-media.sndcdn.com/track.mp3'), true);
  assert.equal(
    isAllowedSoundCloudEndpoint('https://playback.media-streaming.soundcloud.cloud/x/playlist.m3u8'),
    true
  );
  assert.equal(isAllowedSoundCloudEndpoint('http://cf-media.sndcdn.com/track.mp3'), false);
  assert.equal(isAllowedSoundCloudEndpoint('https://127.0.0.1/evil.mp3'), false);
  assert.equal(isAllowedSoundCloudEndpoint('https://evil.com/track.mp3'), false);
});

test('upgradeArtworkUrl upgrades -large to -t500x500 safely', () => {
  assert.equal(
    upgradeArtworkUrl('http://i1.sndcdn.com/artworks-abc-large.jpg'),
    'https://i1.sndcdn.com/artworks-abc-t500x500.jpg'
  );
  assert.equal(upgradeArtworkUrl('https://evil.com/x-large.jpg'), null);
});

test('extractScriptAssetUrls finds a-v2.sndcdn.com asset scripts', () => {
  const html = `<script crossorigin src="https://a-v2.sndcdn.com/assets/48-abc123.js"></script><script src="https://evil.com/bad.js"></script>`;
  assert.deepEqual(extractScriptAssetUrls(html), [
    'https://a-v2.sndcdn.com/assets/48-abc123.js',
  ]);
});

test('formatTelegramCaption builds concise French caption', () => {
  const caption = formatTelegramCaption({
    title: 'Strobe',
    artist: 'deadmau5',
    durationMs: 634000,
    permalinkUrl: 'https://soundcloud.com/deadmau5/strobe',
  });
  assert.match(caption, /deadmau5 — Strobe/);
  assert.match(caption, /10:34/);
});

test('extractPlaylistHydrationFromHtml parses playlist metadata and mixed hydrated/stub tracks', () => {
  const payload = [
    {
      hydratable: 'playlist',
      data: {
        id: 888,
        title: 'Night Drive',
        permalink_url: 'https://soundcloud.com/dj/sets/night-drive',
        artwork_url: 'https://i1.sndcdn.com/artworks-pl-large.jpg',
        track_count: 2,
        user: { username: 'DJ Test' },
        tracks: [
          {
            id: 101,
            title: 'Track One',
            duration: 180000,
            permalink_url: 'https://soundcloud.com/dj/track-one',
            policy: 'ALLOW',
            user: { username: 'DJ Test' },
            media: {
              transcodings: [
                {
                  url: 'https://api-v2.soundcloud.com/media/101/prog',
                  format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
                },
              ],
            },
          },
          {
            id: 102,
            kind: 'track',
            policy: 'MONETIZE',
          },
        ],
      },
    },
  ];
  const html = `<script>window.__sc_hydration = ${JSON.stringify(payload)};</script>`;
  const pl = extractPlaylistHydrationFromHtml(html);
  assert.ok(pl);
  assert.equal(pl.title, 'Night Drive');
  assert.equal(pl.artist, 'DJ Test');
  assert.equal(pl.artworkUrl, 'https://i1.sndcdn.com/artworks-pl-t500x500.jpg');
  assert.equal(pl.entries.length, 2);
  assert.equal(pl.entries[0]?.hydrated?.title, 'Track One');
  assert.equal(pl.entries[1]?.id, 102);
  assert.equal(pl.entries[1]?.hydrated, undefined);
});
