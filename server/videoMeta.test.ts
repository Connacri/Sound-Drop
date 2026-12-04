import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyYtDlpError,
  DownloadFailure,
  formatVideoTelegramCaption,
  isAllowedVideoThumbnailUrl,
  mapYtDlpErrorToFrench,
  MSG_PROTECTED,
  MSG_PROTECTED_COOKIES_FAILED,
  MSG_SHORT_DRAMA_WEB_RESTRICTED,
  MSG_SHORT_DRAMA_WEB_RESTRICTED_COOKIES_FAILED,
  parseYtDlpVideoJson,
} from './videoMeta.ts';
import {
  buildYtDlpBaseArgs,
  decodeCookiesBase64,
  getPreferredYtDlpDownloadUrls,
} from './videoService.ts';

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

test('mapYtDlpErrorToFrench translates YouTube bot-check and Instagram login errors cleanly without exposing cookies env vars', () => {
  const ytErr = mapYtDlpErrorToFrench(
    "ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you're not a bot.",
    'youtube'
  );
  assert.match(ytErr, /anti-bot/);
  assert.doesNotMatch(ytErr, /YTDLP_COOKIES_B64/);

  const igErr = mapYtDlpErrorToFrench(
    'ERROR: [Instagram] empty media response. Use --cookies.',
    'instagram'
  );
  assert.match(igErr, /Instagram/);
  assert.doesNotMatch(igErr, /YTDLP_COOKIES_B64/);

  const sizeErr = mapYtDlpErrorToFrench(
    'File is larger than max-filesize (62914560 bytes)',
    'facebook'
  );
  assert.match(sizeErr, /taille/);
});

test('classifyYtDlpError handles TikTok 203009 Short Drama cleanly with and without cookies', () => {
  const withoutCookies = classifyYtDlpError(
    'ERROR: [TikTok] 7714573320204651794: Video not available, status code 203009',
    'tiktok',
    false
  );
  assert.ok(withoutCookies instanceof DownloadFailure);
  assert.equal(withoutCookies.code, 'protected');
  assert.equal(withoutCookies.userMessage, MSG_PROTECTED);
  assert.equal(withoutCookies.message, MSG_PROTECTED);
  assert.match(withoutCookies.technical, /203009/);
  assert.doesNotMatch(withoutCookies.userMessage, /YTDLP_COOKIES_B64/);

  const withCookies = classifyYtDlpError(
    'ERROR: [TikTok] short drama unsupported type',
    'tiktok',
    true
  );
  assert.equal(withCookies.code, 'protected');
  assert.equal(withCookies.userMessage, MSG_PROTECTED_COOKIES_FAILED);
  assert.equal(withCookies.message, MSG_PROTECTED_COOKIES_FAILED);

  const emptyDramaFormats = classifyYtDlpError(
    'ERROR: [TikTok] 7714862013637217542: No video formats found!',
    'tiktok',
    false,
    { isTikTokDrama: true }
  );
  assert.equal(emptyDramaFormats.code, 'protected');
  assert.equal(emptyDramaFormats.userMessage, MSG_SHORT_DRAMA_WEB_RESTRICTED);

  const emptyDramaFormatsCookies = classifyYtDlpError(
    'ERROR: [TikTok] 7714862013637217542: No video formats found!',
    'tiktok',
    true,
    { isTikTokDrama: true }
  );
  assert.equal(emptyDramaFormatsCookies.code, 'protected');
  assert.equal(
    emptyDramaFormatsCookies.userMessage,
    MSG_SHORT_DRAMA_WEB_RESTRICTED_COOKIES_FAILED
  );
});

test('decodeCookiesBase64 validates base64 strictly and rejects malformed values', () => {
  const sampleNetscape = '# Netscape HTTP Cookie File\n.tiktok.com\tTRUE\t/\tTRUE\t0\tsessionid\tabc123\n';
  const encoded = Buffer.from(sampleNetscape, 'utf8').toString('base64');
  const decoded = decodeCookiesBase64(encoded);
  assert.ok(decoded !== null);
  assert.equal(decoded.toString('utf8'), sampleNetscape);

  assert.equal(decodeCookiesBase64(''), null);
  assert.equal(decodeCookiesBase64('not-valid-base64!!!'), null);
  assert.equal(decodeCookiesBase64('YWJj')?.toString('utf8'), 'abc');
  assert.equal(decodeCookiesBase64('   \n  '), null);
});

test('buildYtDlpBaseArgs sets official yt-dlp flags without requiring cookies', () => {
  const withoutCookies = buildYtDlpBaseArgs(null);
  assert.ok(withoutCookies.includes('--no-config'));
  assert.ok(withoutCookies.includes('--playlist-items'));
  assert.ok(withoutCookies.includes('--remote-components'));
  assert.ok(withoutCookies.includes('ejs:github'));
  assert.ok(withoutCookies.includes('--js-runtimes'));
  assert.ok(!withoutCookies.includes('--cookies'));

  const withCookies = buildYtDlpBaseArgs('/tmp/cookies.txt');
  const idx = withCookies.indexOf('--cookies');
  assert.ok(idx !== -1);
  assert.equal(withCookies[idx + 1], '/tmp/cookies.txt');

  const urls = getPreferredYtDlpDownloadUrls();
  assert.ok(urls.length >= 1);
  if (process.platform === 'linux' && process.arch === 'x64') {
    assert.match(urls[0], /yt-dlp_linux$/);
  }
});

test('parseYtDlpVideoJson unwraps single-item playlist entries and classifies ffmpeg/timeout errors', () => {
  const carousel = parseYtDlpVideoJson(
    {
      _type: 'playlist',
      title: 'Carousel Post',
      uploader: 'ig_creator',
      webpage_url: 'https://www.instagram.com/p/ABC/',
      entries: [
        {
          id: 'clip1',
          duration: 18,
          width: 720,
          height: 1280,
          thumbnail: 'https://scontent.cdninstagram.com/v/thumb1.jpg',
        },
      ],
    },
    'instagram',
    'https://www.instagram.com/p/ABC/'
  );
  assert.equal(carousel.id, 'clip1');
  assert.equal(carousel.title, 'Carousel Post');
  assert.equal(carousel.durationMs, 18000);
  assert.equal(carousel.resolutionLabel, '1280p (720×1280)');
  assert.equal(carousel.thumbnailUrl, 'https://scontent.cdninstagram.com/v/thumb1.jpg');

  const ffmpegErr = classifyYtDlpError(
    'ERROR: You have requested merging of multiple formats but ffmpeg is not installed.',
    'youtube'
  );
  assert.equal(ffmpegErr.code, 'generic');
  assert.match(ffmpegErr.userMessage, /ffmpeg/);

  const timeoutErr = classifyYtDlpError(
    'ERROR: [generic] Read timed out.',
    'generic'
  );
  assert.equal(timeoutErr.code, 'generic');
  assert.match(timeoutErr.userMessage, /trop de temps/);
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

