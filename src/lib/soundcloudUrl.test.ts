import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeDetectedMediaUrl,
  extractFirstUrlFromText,
  formatBytes,
  formatDurationMs,
  parseAndValidateMediaUrl,
  parseAndValidateSoundCloudUrl,
  sanitizeArchiveName,
  sanitizeDownloadFilename,
  sanitizeZipEntryFilename,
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

test('parseAndValidateMediaUrl accepts SoundCloud sets and Spotify playlists/albums', () => {
  const scSet = parseAndValidateMediaUrl(
    'https://soundcloud.com/forss/sets/soulhack?si=xyz'
  );
  assert.equal(scSet.valid, true);
  if (scSet.valid) {
    assert.equal(scSet.platform, 'soundcloud');
    assert.equal(scSet.isPlaylist, true);
    assert.equal(scSet.url, 'https://soundcloud.com/forss/sets/soulhack');
  }

  const spPlaylist = parseAndValidateMediaUrl(
    'https://open.spotify.com/intl-fr/playlist/37i9dQZF1DXcBWIGoYBM5M?si=123'
  );
  assert.equal(spPlaylist.valid, true);
  if (spPlaylist.valid) {
    assert.equal(spPlaylist.platform, 'spotify');
    assert.equal(spPlaylist.isPlaylist, true);
    assert.equal(spPlaylist.spotifyResourceType, 'playlist');
    assert.equal(spPlaylist.spotifyId, '37i9dQZF1DXcBWIGoYBM5M');
  }

  const spAlbum = parseAndValidateMediaUrl(
    'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy'
  );
  assert.equal(spAlbum.valid, true);
  if (spAlbum.valid) {
    assert.equal(spAlbum.platform, 'spotify');
    assert.equal(spAlbum.isPlaylist, true);
    assert.equal(spAlbum.spotifyResourceType, 'album');
    assert.equal(spAlbum.spotifyId, '4aawyAB9vmqN3uQ7FjRGTy');
  }
});

test('sanitizeZipEntryFilename deduplicates names and blocks path traversal', () => {
  const used = new Set<string>();
  const first = sanitizeZipEntryFilename('../Evil', 'Track/Name', used, 1);
  const second = sanitizeZipEntryFilename('../Evil', 'Track/Name', used, 1);
  assert.equal(first.includes('/'), false);
  assert.equal(first.includes('..'), false);
  assert.equal(first, '01 - .Evil - TrackName.mp3');
  assert.equal(second, '01 - .Evil - TrackName (2).mp3');
  assert.equal(sanitizeArchiveName('../../My:Playlist*'), '.MyPlaylist.zip');
});

test('describeDetectedMediaUrl detects SoundCloud and Spotify tracks, playlists, albums, and shortlinks', () => {
  assert.equal(describeDetectedMediaUrl(''), null);
  assert.equal(
    describeDetectedMediaUrl('https://soundcloud.com/forss/flickermood')?.label,
    'Morceau SoundCloud détecté'
  );
  assert.equal(
    describeDetectedMediaUrl('https://soundcloud.com/forss/sets/soulhack')?.label,
    'Playlist SoundCloud détectée'
  );
  assert.equal(
    describeDetectedMediaUrl('https://open.spotify.com/track/2aJDlirz6v2a4HREki98cP')?.label,
    'Morceau Spotify détecté'
  );
  assert.equal(
    describeDetectedMediaUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')?.label,
    'Playlist Spotify détectée'
  );
  assert.equal(
    describeDetectedMediaUrl('https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy')?.label,
    'Album Spotify détecté'
  );
  assert.equal(
    describeDetectedMediaUrl('https://spotify.link/abc123')?.kind,
    'shortlink'
  );
  assert.equal(
    describeDetectedMediaUrl('https://youtu.be/jNQXAC9IVRw')?.label,
    'Vidéo YouTube détectée'
  );
  assert.equal(
    describeDetectedMediaUrl('https://www.youtube.com/shorts/abc1234567')?.label,
    'YouTube Shorts détecté'
  );
  assert.equal(
    describeDetectedMediaUrl('https://www.facebook.com/watch/?v=10153231379946729')?.label,
    'Vidéo Facebook détectée'
  );
  assert.equal(
    describeDetectedMediaUrl('https://www.tiktok.com/@tiktok/video/7106594312292453675')?.label,
    'Vidéo TikTok détectée (détection auto de série)'
  );
  assert.equal(
    describeDetectedMediaUrl('https://www.instagram.com/reel/C8abc12345/?igsh=xyz')?.label,
    'Vidéo / Reel Instagram détecté'
  );
});

test('parseAndValidateMediaUrl validates YouTube, Facebook, TikTok, and Instagram video URLs', () => {
  const yt = parseAndValidateMediaUrl('https://youtu.be/jNQXAC9IVRw?si=test');
  assert.equal(yt.valid, true);
  if (yt.valid) {
    assert.equal(yt.platform, 'youtube');
    assert.equal(yt.mediaCategory, 'video');
    assert.equal(yt.url, 'https://www.youtube.com/watch?v=jNQXAC9IVRw');
  }

  const fb = parseAndValidateMediaUrl('https://fb.watch/abc12345/');
  assert.equal(fb.valid, true);
  if (fb.valid) {
    assert.equal(fb.platform, 'facebook');
    assert.equal(fb.mediaCategory, 'video');
  }

  const tt = parseAndValidateMediaUrl(
    'https://www.tiktok.com/@tiktok/video/7106594312292453675?is_from_webapp=1'
  );
  assert.equal(tt.valid, true);
  if (tt.valid) {
    assert.equal(tt.platform, 'tiktok');
    assert.equal(tt.mediaCategory, 'video');
    assert.equal(tt.url, 'https://www.tiktok.com/@tiktok/video/7106594312292453675');
  }

  const ig = parseAndValidateMediaUrl(
    'https://www.instagram.com/reels/C8abc12345/?igsh=xyz'
  );
  assert.equal(ig.valid, true);
  if (ig.valid) {
    assert.equal(ig.platform, 'instagram');
    assert.equal(ig.mediaCategory, 'video');
    assert.equal(ig.url, 'https://www.instagram.com/reel/C8abc12345/');
  }

  assert.equal(
    sanitizeDownloadFilename('Channel', 'Clip:2026', 'mp4'),
    'Channel - Clip2026.mp4'
  );
});

test('parseAndValidateMediaUrl accepts arbitrary public video domains while blocking local/private hosts', () => {
  const vimeo = parseAndValidateMediaUrl('https://vimeo.com/76979871');
  assert.equal(vimeo.valid, true);
  if (vimeo.valid) {
    assert.equal(vimeo.platform, 'generic');
    assert.equal(vimeo.mediaCategory, 'video');
    assert.equal(vimeo.url, 'https://vimeo.com/76979871');
  }

  const xPost = parseAndValidateMediaUrl('x.com/SpaceX/status/123456789?s=20');
  assert.equal(xPost.valid, true);
  if (xPost.valid) {
    assert.equal(xPost.platform, 'generic');
    assert.equal(xPost.mediaCategory, 'video');
    assert.equal(xPost.url, 'https://x.com/SpaceX/status/123456789?s=20');
  }

  assert.equal(
    describeDetectedMediaUrl('https://www.dailymotion.com/video/x8abcd')?.label,
    'Lien vidéo web (dailymotion.com)'
  );

  // SSRF / non-public hosts must stay strictly blocked
  assert.equal(parseAndValidateMediaUrl('http://127.0.0.1:8080/video.mp4').valid, false);
  assert.equal(parseAndValidateMediaUrl('http://[::1]/video.mp4').valid, false);
  assert.equal(parseAndValidateMediaUrl('http://[::ffff:127.0.0.1]/video.mp4').valid, false);
  assert.equal(parseAndValidateMediaUrl('http://2130706433/video.mp4').valid, false);
  assert.equal(parseAndValidateMediaUrl('http://redis:6379/').valid, false);
  assert.equal(parseAndValidateMediaUrl('https://intranet.internal/video').valid, false);
  assert.equal(parseAndValidateMediaUrl('javascript:alert(1)').valid, false);
});

test('parseAndValidateMediaUrl validates TikTok playlists, collections, and short dramas with MP4 ZIP naming', () => {
  const ttPlaylist = parseAndValidateMediaUrl(
    'https://www.tiktok.com/@gordonramsayofficial/playlist/Recipes-6953995001084922630'
  );
  assert.equal(ttPlaylist.valid, true);
  if (ttPlaylist.valid) {
    assert.equal(ttPlaylist.platform, 'tiktok');
    assert.equal(ttPlaylist.mediaCategory, 'video');
    assert.equal(ttPlaylist.isPlaylist, true);
    assert.equal(ttPlaylist.tiktokResourceType, 'playlist');
    assert.equal(ttPlaylist.tiktokSeriesId, '6953995001084922630');
  }

  const ttDrama = parseAndValidateMediaUrl(
    'https://www.tiktok.com/shortdrama/episode/7711549754160845825/1'
  );
  assert.equal(ttDrama.valid, true);
  if (ttDrama.valid) {
    assert.equal(ttDrama.platform, 'tiktok');
    assert.equal(ttDrama.isPlaylist, true);
    assert.equal(ttDrama.tiktokResourceType, 'shortdrama');
    assert.equal(ttDrama.tiktokSeriesId, '7711549754160845825');
  }

  assert.equal(
    describeDetectedMediaUrl(
      'https://www.tiktok.com/@gordonramsayofficial/playlist/Recipes-6953995001084922630'
    )?.label,
    'Série / Playlist TikTok détectée'
  );

  const used = new Set<string>();
  const ep1 = sanitizeZipEntryFilename('Chef', 'Episode 1', used, 1, 'mp4');
  const ep2 = sanitizeZipEntryFilename('Chef', 'Episode 1', used, 1, 'mp4');
  assert.equal(ep1, '01 - Chef - Episode 1.mp4');
  assert.equal(ep2, '01 - Chef - Episode 1 (2).mp4');
});

