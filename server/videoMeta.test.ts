import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatVideoTelegramCaption,
  isAllowedVideoThumbnailUrl,
  mapYtDlpErrorToFrench,
  parseYtDlpVideoJson,
} from './videoMeta.ts';

test('isAllowedVideoThumbnailUrl allows official HTTPS video CDNs and blocks untrusted hosts', () => {
  assert.equal(
    isAllowedVideoThumbnailUrl('https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg'),
    true
  );
  assert.equal(
    isAllowedVideoThumbnailUrl('https://video-bru2-1.xx.fbcdn.net/v/thumb.jpg'),
    true
  );
  assert.equal(
    isAllowedVideoThumbnailUrl('https://p16-sign-va.tiktokcdn.com/obj/thumb.jpeg'),
    true
  );
  assert.equal(
    isAllowedVideoThumbnailUrl('https://scontent.cdninstagram.com/v/thumb.jpg'),
    true
  );
  assert.equal(isAllowedVideoThumbnailUrl('http://i.ytimg.com/vi/x/hq.jpg'), false);
  assert.equal(isAllowedVideoThumbnailUrl('https://evil.example.com/a.jpg'), false);
});

test('parseYtDlpVideoJson extracts clean video metadata and ignores untrusted thumbnails', () => {
  const video = parseYtDlpVideoJson(
    {
      id: '7106594312292453675',
      title: 'TikTok Sample Clip',
      uploader: 'tiktok',
      duration: 15.2,
      height: 1080,
      width: 1080,
      filesize_approx: 3_350_000,
      thumbnail: 'https://evil.example.com/bad.jpg',
      thumbnails: [
        { url: 'https://p16-sign-va.tiktokcdn.com/obj/valid-thumb.jpeg' },
      ],
      webpage_url: 'https://www.tiktok.com/@tiktok/video/7106594312292453675',
    },
    'tiktok',
    'https://www.tiktok.com/@tiktok/video/7106594312292453675'
  );

  assert.equal(video.platform, 'tiktok');
  assert.equal(video.title, 'TikTok Sample Clip');
  assert.equal(video.uploader, 'tiktok');
  assert.equal(video.durationMs, 15200);
  assert.equal(video.resolutionLabel, '1080p (1080×1080)');
  assert.equal(
    video.thumbnailUrl,
    'https://p16-sign-va.tiktokcdn.com/obj/valid-thumb.jpeg'
  );
});

test('mapYtDlpErrorToFrench translates YouTube bot-check and Instagram login errors cleanly', () => {
  const ytErr = mapYtDlpErrorToFrench(
    "ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you're not a bot.",
    'youtube'
  );
  assert.match(ytErr, /YTDLP_COOKIES_B64/);

  const igErr = mapYtDlpErrorToFrench(
    'ERROR: [Instagram] empty media response. Use --cookies.',
    'instagram'
  );
  assert.match(igErr, /Instagram/);

  const sizeErr = mapYtDlpErrorToFrench(
    'File is larger than max-filesize (62914560 bytes)',
    'facebook'
  );
  assert.match(sizeErr, /taille/);
});

test('formatVideoTelegramCaption builds concise French video caption', () => {
  const caption = formatVideoTelegramCaption({
    id: '123',
    title: 'Demo Clip',
    uploader: 'Creator',
    durationMs: 74000,
    permalinkUrl: 'https://www.facebook.com/watch/?v=123',
    thumbnailUrl: null,
    platform: 'facebook',
    resolutionLabel: '720p',
    formatLabel: 'MP4 (H.264 / AAC)',
    filesizeApproxBytes: null,
  });
  assert.match(caption, /Creator — Demo Clip/);
  assert.match(caption, /Plateforme : Facebook/);
  assert.match(caption, /1:14/);
});

test('generic platform allows public HTTPS thumbnails, derives extractor label, and maps unsupported URLs cleanly', () => {
  assert.equal(
    isAllowedVideoThumbnailUrl('https://i.vimeocdn.com/video/123.jpg', 'generic'),
    true
  );
  assert.equal(
    isAllowedVideoThumbnailUrl('https://127.0.0.1/bad.jpg', 'generic'),
    false
  );

  const parsed = parseYtDlpVideoJson(
    {
      id: '76979871',
      title: 'The New Vimeo Player',
      uploader: 'Vimeo',
      duration: 62,
      extractor_key: 'Vimeo',
      thumbnail: 'https://i.vimeocdn.com/video/123.jpg',
      webpage_url: 'https://vimeo.com/76979871',
    },
    'generic',
    'https://vimeo.com/76979871'
  );
  assert.equal(parsed.platform, 'generic');
  assert.equal(parsed.platformLabel, 'Vimeo');
  assert.equal(parsed.thumbnailUrl, 'https://i.vimeocdn.com/video/123.jpg');

  const unsupportedMsg = mapYtDlpErrorToFrench(
    'ERROR: Unsupported URL: https://example.com/no-video',
    'generic'
  );
  assert.match(unsupportedMsg, /Aucune vidéo publique/);
});

