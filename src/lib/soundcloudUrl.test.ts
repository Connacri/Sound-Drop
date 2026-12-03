import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractFirstUrlFromText,
  formatBytes,
  formatDurationMs,
  parseAndValidateSoundCloudUrl,
  sanitizeDownloadFilename,
} from './soundcloudUrl.ts';

test('parseAndValidateSoundCloudUrl accepts standard SoundCloud track URLs and strips tracking params', () => {
  const result = parseAndValidateSoundCloudUrl(
    'https://soundcloud.com/forss/flickermood?si=abc123&utm_source=clipboard'
  );
  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.url, 'https://soundcloud.com/forss/flickermood');
    assert.equal(result.isShortLink, false);
    assert.equal(result.isPlaylist, false);
  }
});

test('parseAndValidateSoundCloudUrl extracts SoundCloud link embedded in Telegram message text', () => {
  const result = parseAndValidateSoundCloudUrl(
    'Écoute ce son ! https://m.soundcloud.com/deadmau5/strobe-1, trop lourd'
  );
  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.url, 'https://soundcloud.com/deadmau5/strobe-1');
  }
});

test('parseAndValidateSoundCloudUrl accepts on.soundcloud.com short links', () => {
  const result = parseAndValidateSoundCloudUrl('https://on.soundcloud.com/xyz123');
  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.isShortLink, true);
    assert.equal(result.url, 'https://on.soundcloud.com/xyz123');
  }
});

test('parseAndValidateSoundCloudUrl rejects playlists, profile pages, and SSRF hosts', () => {
  const playlist = parseAndValidateSoundCloudUrl(
    'https://soundcloud.com/artist/sets/my-playlist'
  );
  assert.equal(playlist.valid, false);

  const profileOnly = parseAndValidateSoundCloudUrl('https://soundcloud.com/artist');
  assert.equal(profileOnly.valid, false);

  const discover = parseAndValidateSoundCloudUrl('https://soundcloud.com/discover/sets');
  assert.equal(discover.valid, false);

  const loopback = parseAndValidateSoundCloudUrl('http://127.0.0.1:3000/api/bot/status');
  assert.equal(loopback.valid, false);

  const metadata = parseAndValidateSoundCloudUrl('http://169.254.169.254/latest/meta-data');
  assert.equal(metadata.valid, false);

  const otherDomain = parseAndValidateSoundCloudUrl('https://youtube.com/watch?v=123');
  assert.equal(otherDomain.valid, false);
});

test('extractFirstUrlFromText handles bare soundcloud.com links', () => {
  assert.equal(
    extractFirstUrlFromText('soundcloud.com/forss/flickermood'),
    'https://soundcloud.com/forss/flickermood'
  );
  assert.equal(extractFirstUrlFromText('   '), null);
});

test('formatDurationMs formats seconds, minutes, and hours cleanly', () => {
  assert.equal(formatDurationMs(0), '0:00');
  assert.equal(formatDurationMs(65000), '1:05');
  assert.equal(formatDurationMs(222000), '3:42');
  assert.equal(formatDurationMs(3661000), '1:01:01');
});

test('formatBytes formats Ko and Mo in French notation', () => {
  assert.equal(formatBytes(512000), '500 Ko');
  assert.equal(formatBytes(4_500_000), '4,3 Mo');
});

test('sanitizeDownloadFilename strips illegal path characters', () => {
  assert.equal(
    sanitizeDownloadFilename('DJ / Test:Mix*', 'Track <01>? "Live"'),
    'DJ TestMix - Track 01 Live.mp3'
  );
});

test('parseAndValidateSoundCloudUrl accepts Spotify track links and rejects Spotify playlists/albums', () => {
  const std = parseAndValidateSoundCloudUrl(
    'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=abc123'
  );
  assert.equal(std.valid, true);
  if (std.valid) {
    assert.equal(std.platform, 'spotify');
    assert.equal(std.spotifyTrackId, '4cOdK2wGLETKBW3PvgPWqT');
    assert.equal(std.url, 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT');
  }

  const intl = parseAndValidateSoundCloudUrl(
    'https://open.spotify.com/intl-fr/track/4cOdK2wGLETKBW3PvgPWqT?si=xyz'
  );
  assert.equal(intl.valid, true);
  if (intl.valid) {
    assert.equal(intl.platform, 'spotify');
    assert.equal(intl.spotifyTrackId, '4cOdK2wGLETKBW3PvgPWqT');
  }

  const shortSpotify = parseAndValidateSoundCloudUrl('https://spotify.link/abc123XYZ');
  assert.equal(shortSpotify.valid, true);
  if (shortSpotify.valid) {
    assert.equal(shortSpotify.platform, 'spotify');
    assert.equal(shortSpotify.isShortLink, true);
  }

  const playlist = parseAndValidateSoundCloudUrl(
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'
  );
  assert.equal(playlist.valid, false);

  const album = parseAndValidateSoundCloudUrl(
    'https://open.spotify.com/album/1234567890abcdef123456'
  );
  assert.equal(album.valid, false);
});
