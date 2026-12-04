import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  isBlockedIpLiteral,
  isVideoPlatform,
  parseAndValidateMediaUrl,
  sanitizeDownloadFilename,
  type VideoPlatform,
} from '../src/lib/soundcloudUrl.ts';
import type { ResolvedVideo } from '../src/types/bot.ts';
import { TELEGRAM_MAX_AUDIO_BYTES } from './soundcloud.ts';
import {
  resolveTikTokSeriesForUrl,
  type TikTokSeriesResolution,
} from './tiktokSeriesService.ts';
import {
  classifyYtDlpError,
  DownloadFailure,
  MSG_GENERIC,
  parseYtDlpVideoJson,
} from './videoMeta.ts';

const execFileAsync = promisify(execFile);
const EXPLICIT_FFMPEG_BIN = process.env.FFMPEG_PATH?.trim() || null;

const VIDEO_CACHE_TTL_MS = 90_000;
const MAX_VIDEO_CACHE_ENTRIES = 4;
const MAX_CACHEABLE_VIDEO_BYTES = 50 * 1024 * 1024;
const YTDLP_DOWNLOAD_URL =
  'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';
const RUNTIME_YTDLP_PATH = path.join(os.tmpdir(), 'sounddrop-bin', 'yt-dlp');
const YTDLP_STALE_AGE_MS = 24 * 60 * 60 * 1000;

let resolvedYtDlpBinPromise: Promise<string> | null = null;
let cachedFfmpegAvailablePromise: Promise<boolean> | null = null;
const downloadCache = new Map<
  string,
  { expiresAt: number; result: DownloadedVideoResult }
>();
const inFlightDownloads = new Map<string, Promise<DownloadedVideoResult>>();
const metaCache = new Map<string, { expiresAt: number; video: ResolvedVideo }>();
const inFlightMeta = new Map<string, Promise<ResolvedVideo>>();

export function getPreferredYtDlpDownloadUrls(): string[] {
  const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
  if (process.platform === 'linux') {
    if (process.arch === 'arm64') {
      return [`${base}/yt-dlp_linux_aarch64`, `${base}/yt-dlp`];
    }
    if (process.arch === 'x64') {
      return [`${base}/yt-dlp_linux`, `${base}/yt-dlp`];
    }
  } else if (process.platform === 'darwin') {
    return [`${base}/yt-dlp_macos`, `${base}/yt-dlp`];
  }
  return [`${base}/yt-dlp`];
}

async function fileExistsExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function isFileFresh(filePath: string, maxAgeMs: number): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return Date.now() - stat.mtimeMs < maxAgeMs;
  } catch {
    return false;
  }
}

async function binarySupportsImpersonation(binPath: string): Promise<boolean> {
  try {
    const { stdout, stderr } = await execFileAsync(
      binPath,
      ['--list-impersonate-targets'],
      { timeout: 6000 }
    );
    return `${stdout}\n${stderr}`.toLowerCase().includes('curl_cffi');
  } catch {
    return false;
  }
}

async function hasFfmpegBinary(): Promise<boolean> {
  if (cachedFfmpegAvailablePromise) return cachedFfmpegAvailablePromise;
  cachedFfmpegAvailablePromise = (async () => {
    const bin = EXPLICIT_FFMPEG_BIN || 'ffmpeg';
    try {
      await execFileAsync(bin, ['-version'], { timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  })();
  return cachedFfmpegAvailablePromise;
}

async function downloadLatestYtDlpToRuntime(): Promise<string> {
  const dir = path.dirname(RUNTIME_YTDLP_PATH);
  await fs.mkdir(dir, { recursive: true });

  const urls = getPreferredYtDlpDownloadUrls();
  let lastError: Error | null = null;
  for (const downloadUrl of urls) {
    try {
      const res = await fetch(downloadUrl, {
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status} on ${downloadUrl}`);
        continue;
      }
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.byteLength < 100_000) {
        lastError = new Error(`Downloaded yt-dlp asset too small (${bytes.byteLength} B)`);
        continue;
      }
      const tmpFile = `${RUNTIME_YTDLP_PATH}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmpFile, bytes, { mode: 0o755 });
      await fs.chmod(tmpFile, 0o755);
      await fs.rename(tmpFile, RUNTIME_YTDLP_PATH);
      return RUNTIME_YTDLP_PATH;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw (
    lastError ||
    new Error("Impossible d'initialiser l'extracteur vidéo yt-dlp sur ce serveur.")
  );
}

export async function ensureYtDlpBinary(): Promise<string> {
  if (resolvedYtDlpBinPromise) {
    return resolvedYtDlpBinPromise;
  }

  resolvedYtDlpBinPromise = (async () => {
    const explicitPath = process.env.YTDLP_PATH?.trim();
    if (explicitPath && (await fileExistsExecutable(explicitPath))) {
      return explicitPath;
    }

    const expectsBundledImpersonation =
      (process.platform === 'linux' &&
        (process.arch === 'x64' || process.arch === 'arm64')) ||
      process.platform === 'darwin';

    const isReadyCandidate = async (candidate: string): Promise<boolean> => {
      if (!(await fileExistsExecutable(candidate))) return false;
      if (!(await isFileFresh(candidate, YTDLP_STALE_AGE_MS))) return false;
      if (expectsBundledImpersonation) {
        return binarySupportsImpersonation(candidate);
      }
      return true;
    };

    if (await isReadyCandidate(RUNTIME_YTDLP_PATH)) {
      return RUNTIME_YTDLP_PATH;
    }

    const systemCandidates = [
      '/usr/local/bin/yt-dlp',
      '/usr/bin/yt-dlp',
      '/tmp/ytdlp-test/yt-dlp',
    ];

    for (const candidate of systemCandidates) {
      if (await isReadyCandidate(candidate)) {
        return candidate;
      }
    }

    // Download/refresh standalone binary (with curl_cffi + ejs) from GitHub releases
    try {
      return await downloadLatestYtDlpToRuntime();
    } catch {
      // Fallback to any existing system binary or PATH if offline/rate-limited
    }

    for (const candidate of [...systemCandidates, RUNTIME_YTDLP_PATH]) {
      if (await fileExistsExecutable(candidate)) {
        return candidate;
      }
    }

    try {
      await execFileAsync('yt-dlp', ['--version'], { timeout: 5000 });
      return 'yt-dlp';
    } catch {
      throw new Error(
        "Impossible d'initialiser l'extracteur vidéo yt-dlp sur ce serveur."
      );
    }
  })();

  try {
    return await resolvedYtDlpBinPromise;
  } catch (err) {
    resolvedYtDlpBinPromise = null;
    throw err;
  }
}

export function buildYtDlpBaseArgs(cookiePath: string | null): string[] {
  return [
    '--no-config',
    '--no-warnings',
    '--no-playlist',
    '--playlist-items',
    '1',
    '--socket-timeout',
    '15',
    '--retries',
    '3',
    '--js-runtimes',
    `node:${process.execPath}`,
    '--remote-components',
    'ejs:github',
    ...(cookiePath ? ['--cookies', cookiePath] : []),
  ];
}

export function decodeCookiesBase64(raw?: string): Buffer | null {
  const cleaned = (raw ?? '').replace(/\s+/g, '');
  if (!cleaned) return null;
  if (cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    return null;
  }
  const decoded = Buffer.from(cleaned, 'base64');
  if (decoded.byteLength === 0 || !decoded.toString('utf8').trim()) {
    return null;
  }
  return decoded;
}

export function hasConfiguredYtDlpCookies(): boolean {
  if (process.env.YTDLP_COOKIES_PATH?.trim()) {
    return true;
  }
  return decodeCookiesBase64(process.env.YTDLP_COOKIES_B64) !== null;
}

async function prepareOptionalCookies(tmpDir: string): Promise<string | null> {
  const pathEnv = process.env.YTDLP_COOKIES_PATH?.trim();
  if (pathEnv) {
    try {
      await fs.access(pathEnv, fs.constants.R_OK);
      return pathEnv;
    } catch {
      // Fallback to B64 if path unreadable
    }
  }

  const rawB64 = process.env.YTDLP_COOKIES_B64?.trim();
  if (!rawB64) return null;

  const decoded = decodeCookiesBase64(rawB64);
  if (!decoded) {
    console.error(
      "YTDLP_COOKIES_B64 n'est pas du base64 valide, cookies ignorés."
    );
    return null;
  }

  try {
    const cookiePath = path.join(tmpDir, 'cookies.txt');
    await fs.writeFile(cookiePath, decoded, { mode: 0o600 });
    await fs.chmod(cookiePath, 0o600).catch(() => {});
    return cookiePath;
  } catch {
    return null;
  }
}

function validateVideoInput(rawInput: string): {
  url: string;
  platform: VideoPlatform;
  isShortLink: boolean;
  tiktokResourceType?: 'video' | 'playlist' | 'collection' | 'shortdrama';
} {
  const validated = parseAndValidateMediaUrl(rawInput);
  if (!validated.valid) {
    throw new Error(validated.error);
  }
  if (!isVideoPlatform(validated.platform)) {
    throw new Error(
      'Ce lien correspond à un flux audio SoundCloud ou Spotify.'
    );
  }
  return {
    url: validated.url,
    platform: validated.platform,
    isShortLink: validated.isShortLink,
    tiktokResourceType: validated.tiktokResourceType,
  };
}

async function assertPublicDnsResolution(targetUrl: string): Promise<void> {
  let hostname = '';
  try {
    hostname = new URL(targetUrl).hostname;
  } catch {
    throw new Error('URL vidéo invalide.');
  }
  if (!hostname || isBlockedIpLiteral(hostname)) {
    throw new Error('Adresse locale ou privée non autorisée.');
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) {
      throw new Error('Nom de domaine introuvable.');
    }
    for (const rec of records) {
      if (isBlockedIpLiteral(rec.address)) {
        throw new Error('Adresse locale ou privée non autorisée.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('non autorisée')) {
      throw err;
    }
    throw new Error(`Impossible de joindre le domaine ${hostname}.`);
  }
}

function extractStderrMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { stderr?: unknown; message?: unknown };
    const stderr = typeof e.stderr === 'string' ? e.stderr : '';
    const msg = typeof e.message === 'string' ? e.message : '';
    return `${stderr}\n${msg}`.trim();
  }
  return String(err);
}

export async function resolveVideoMetadata(
  rawInput: string
): Promise<ResolvedVideo> {
  const { url, platform, tiktokResourceType } = validateVideoInput(rawInput);
  await assertPublicDnsResolution(url);
  const now = Date.now();
  const cached = metaCache.get(url);
  if (cached && cached.expiresAt > now) {
    return cached.video;
  }

  const pending = inFlightMeta.get(url);
  if (pending) return pending;

  const task = (async () => {
    const ytDlpBin = await ensureYtDlpBinary();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sounddrop-vmeta-'));

    try {
      const seriesResult =
        platform === 'tiktok' ? await resolveTikTokSeriesForUrl(url) : null;

      // Direct TikTok playlist/collection/shortdrama link: return series + first episode immediately
      if (
        seriesResult?.series &&
        seriesResult.fallbackVideoMeta &&
        tiktokResourceType &&
        tiktokResourceType !== 'video'
      ) {
        metaCache.set(url, {
          expiresAt: Date.now() + VIDEO_CACHE_TTL_MS,
          video: seriesResult.fallbackVideoMeta,
        });
        return seriesResult.fallbackVideoMeta;
      }

      const targetUrl = seriesResult?.resolvedCanonicalUrl || url;
      if (targetUrl !== url) {
        validateVideoInput(targetUrl);
        await assertPublicDnsResolution(targetUrl);
      }

      const cookiePath = await prepareOptionalCookies(tmpDir);
      const cookiesInUse = Boolean(cookiePath);
      const baseArgs = buildYtDlpBaseArgs(cookiePath);

      let stdout = '';
      let ytDlpFailure: DownloadFailure | null = null;
      let useImpersonate = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const args = [
          ...baseArgs,
          ...(useImpersonate ? ['--impersonate', 'chrome'] : []),
          '--dump-single-json',
          '--skip-download',
          '--',
          targetUrl,
        ];
        try {
          const execRes = await execFileAsync(ytDlpBin, args, {
            timeout: 30000,
            maxBuffer: 10 * 1024 * 1024,
          });
          stdout = execRes.stdout;
          ytDlpFailure = null;
          break;
        } catch (err) {
          const errText = extractStderrMessage(err);
          const isTransientTikTok =
            platform === 'tiktok' &&
            !errText.includes('203009') &&
            !errText.toLowerCase().includes('short drama') &&
            (errText.includes('Unexpected response') ||
              errText.includes('Unable to extract webpage video data'));
          if (attempt < 2 && isTransientTikTok) {
            await new Promise((r) => setTimeout(r, (attempt + 1) * 800));
            continue;
          }
          const isGenericTlsChallenge =
            platform === 'generic' &&
            !useImpersonate &&
            (errText.includes('403') ||
              errText.toLowerCase().includes('cloudflare') ||
              errText.toLowerCase().includes('impersonate'));
          if (
            attempt === 0 &&
            isGenericTlsChallenge &&
            (await binarySupportsImpersonation(ytDlpBin))
          ) {
            useImpersonate = true;
            continue;
          }
          ytDlpFailure = classifyYtDlpError(errText, platform, cookiesInUse);
          break;
        }
      }

      if (ytDlpFailure) {
        if (seriesResult?.series && seriesResult.fallbackVideoMeta) {
          const isTikTokDrama = seriesResult.series.kind === 'tiktok_drama';
          const refinedFailure = isTikTokDrama
            ? classifyYtDlpError(
                ytDlpFailure.technical,
                platform,
                cookiesInUse,
                { isTikTokDrama: true }
              )
            : ytDlpFailure;
          const meta: ResolvedVideo = isTikTokDrama
            ? {
                ...seriesResult.fallbackVideoMeta,
                series: {
                  ...seriesResult.series,
                  webStreamRestricted: true,
                },
                streamUnavailableReason: refinedFailure.userMessage,
              }
            : seriesResult.fallbackVideoMeta;
          metaCache.set(url, {
            expiresAt: Date.now() + VIDEO_CACHE_TTL_MS,
            video: meta,
          });
          return meta;
        }
        if (seriesResult?.restrictedDramaStatusCode === 203009) {
          throw classifyYtDlpError(
            'Video not available, status code 203009',
            platform,
            cookiesInUse,
            { isTikTokDrama: true }
          );
        }
        if (seriesResult?.restrictedDramaError) {
          throw new DownloadFailure(
            'protected',
            seriesResult.restrictedDramaError,
            ytDlpFailure.technical
          );
        }
        throw ytDlpFailure;
      }

      const parsed = JSON.parse(stdout) as Record<string, unknown>;
      const video = parseYtDlpVideoJson(parsed, platform, targetUrl);
      if (seriesResult?.series) {
        video.series = seriesResult.series;
      }

      metaCache.set(url, { expiresAt: Date.now() + VIDEO_CACHE_TTL_MS, video });
      while (metaCache.size > 16) {
        const oldestKey = metaCache.keys().next().value;
        if (!oldestKey) break;
        metaCache.delete(oldestKey);
      }
      return video;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      inFlightMeta.delete(url);
    }
  })();

  inFlightMeta.set(url, task);
  return task;
}

export interface DownloadedVideoResult {
  video: ResolvedVideo;
  buffer: Buffer;
  sizeBytes: number;
  filename: string;
  mimeType: 'video/mp4' | 'video/webm' | 'audio/mpeg';
  telegramSizeOk: boolean;
}

export async function downloadVideoMedia(
  rawInput: string,
  options: { audioOnly?: boolean; telegramTarget?: boolean } = {}
): Promise<DownloadedVideoResult> {
  const validatedInput = validateVideoInput(rawInput);
  let targetUrl = validatedInput.url;
  const platform = validatedInput.platform;

  let resolvedSeries: TikTokSeriesResolution | null = null;
  if (
    platform === 'tiktok' &&
    (validatedInput.isShortLink ||
      (validatedInput.tiktokResourceType &&
        validatedInput.tiktokResourceType !== 'video'))
  ) {
    resolvedSeries = await resolveTikTokSeriesForUrl(validatedInput.url);
    if (
      validatedInput.tiktokResourceType &&
      validatedInput.tiktokResourceType !== 'video' &&
      resolvedSeries.series?.episodes[0]?.permalinkUrl
    ) {
      targetUrl = resolvedSeries.series.episodes[0].permalinkUrl;
    } else if (resolvedSeries.resolvedCanonicalUrl) {
      targetUrl = resolvedSeries.resolvedCanonicalUrl;
    }
    validateVideoInput(targetUrl);
  }

  await assertPublicDnsResolution(targetUrl);
  const url = targetUrl;
  const audioOnly = Boolean(options.audioOnly);
  const telegramTarget = Boolean(options.telegramTarget);
  const cacheKey = `${url}|audio=${audioOnly}|tg=${telegramTarget}`;

  const now = Date.now();
  const cached = downloadCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }

  const pending = inFlightDownloads.get(cacheKey);
  if (pending) return pending;

  const task = (async () => {
    const ytDlpBin = await ensureYtDlpBinary();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sounddrop-vid-'));

    try {
      const cookiePath = await prepareOptionalCookies(tmpDir);
      const cookiesInUse = Boolean(cookiePath);
      const ffmpegAvailable = await hasFfmpegBinary();
      const outputTemplate = path.join(tmpDir, 'media.%(ext)s');

      if (audioOnly && !ffmpegAvailable) {
        throw new DownloadFailure(
          'generic',
          'Le convertisseur média (ffmpeg) est manquant sur ce serveur pour extraire le MP3.',
          'ffmpeg missing for audioOnly extraction'
        );
      }

      const formatSelector = audioOnly
        ? 'bestaudio/best'
        : ffmpegAvailable
          ? 'bv*[ext=mp4][vcodec^=avc]+ba[ext=m4a]/bv*[ext=mp4][vcodec^=h264]+ba[ext=m4a]/b[ext=mp4][vcodec^=avc]/b[ext=mp4][vcodec^=h264][format_id!=download]/b[ext=mp4][vcodec^=h264]/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b'
          : 'b[ext=mp4][vcodec^=avc]/b[ext=mp4][vcodec^=h264][format_id!=download]/b[ext=mp4][vcodec^=h264]/b[ext=mp4]/b';

      const baseArgs = buildYtDlpBaseArgs(cookiePath);
      let stdout = '';
      let useImpersonate = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const args = [
          ...baseArgs,
          ...(useImpersonate ? ['--impersonate', 'chrome'] : []),
          '--no-exec',
          ...(EXPLICIT_FFMPEG_BIN ? ['--ffmpeg-location', EXPLICIT_FFMPEG_BIN] : []),
          '-f',
          formatSelector,
          ...(audioOnly
            ? ['-x', '--audio-format', 'mp3', '--audio-quality', '192K']
            : ffmpegAvailable
              ? ['--merge-output-format', 'mp4']
              : []),
          '--print-json',
          '-o',
          outputTemplate,
          '--',
          url,
        ];
        try {
          const execRes = await execFileAsync(ytDlpBin, args, {
            maxBuffer: 50 * 1024 * 1024,
          });
          stdout = execRes.stdout;
          break;
        } catch (err) {
          const errText = extractStderrMessage(err);
          const lowerErr = errText.toLowerCase();
          const isTransientTikTok =
            platform === 'tiktok' &&
            !errText.includes('203009') &&
            !lowerErr.includes('short drama') &&
            !lowerErr.includes('no video formats found') &&
            (errText.includes('Unexpected response') ||
              errText.includes('Unable to extract webpage video data'));
          if (attempt < 2 && isTransientTikTok) {
            await new Promise((r) => setTimeout(r, (attempt + 1) * 800));
            continue;
          }
          const isGenericTlsChallenge =
            platform === 'generic' &&
            !useImpersonate &&
            (errText.includes('403') ||
              lowerErr.includes('cloudflare') ||
              lowerErr.includes('impersonate'));
          if (
            attempt === 0 &&
            isGenericTlsChallenge &&
            (await binarySupportsImpersonation(ytDlpBin))
          ) {
            useImpersonate = true;
            continue;
          }
          if (platform === 'tiktok') {
            if (!resolvedSeries) {
              resolvedSeries = await resolveTikTokSeriesForUrl(url).catch(() => null);
            }
            if (resolvedSeries?.restrictedDramaStatusCode === 203009) {
              throw classifyYtDlpError(
                'Video not available, status code 203009',
                platform,
                cookiesInUse,
                { isTikTokDrama: true }
              );
            }
            const isTikTokDrama =
              resolvedSeries?.series?.kind === 'tiktok_drama';
            throw classifyYtDlpError(errText, platform, cookiesInUse, {
              isTikTokDrama,
            });
          }
          throw classifyYtDlpError(errText, platform, cookiesInUse);
        }
      }

      const expectedExt = audioOnly ? '.mp3' : '.mp4';
      const files = await fs.readdir(tmpDir);
      const mediaFile =
        files.find((f) => f === `media${expectedExt}`) ||
        files.find(
          (f) => f.startsWith('media.') && !f.endsWith('.part') && !f.endsWith('.ytdl')
        );

      if (!mediaFile) {
        throw new DownloadFailure(
          'generic',
          MSG_GENERIC,
          'Le téléchargement de la vidéo n’a produit aucun fichier exploitable.'
        );
      }

      const fullPath = path.join(tmpDir, mediaFile);
      const buffer = await fs.readFile(fullPath);
      const jsonLine = stdout
        .trim()
        .split('\n')
        .reverse()
        .find((line) => line.startsWith('{'));
      const rawMeta = jsonLine
        ? (JSON.parse(jsonLine) as Record<string, unknown>)
        : {};
      const actualExt = path.extname(mediaFile).toLowerCase();
      const resolvedExt: 'mp3' | 'mp4' | 'webm' = audioOnly
        ? 'mp3'
        : actualExt === '.webm'
          ? 'webm'
          : 'mp4';

      const video = parseYtDlpVideoJson(rawMeta, platform, url);
      if (audioOnly) {
        video.formatLabel = 'MP3 extrait (192 kbps)';
      } else if (resolvedExt === 'webm') {
        video.formatLabel = 'WebM (VP9 / Opus)';
      }

      const filename = sanitizeDownloadFilename(
        video.uploader,
        video.title,
        resolvedExt
      );

      const result: DownloadedVideoResult = {
        video,
        buffer,
        sizeBytes: buffer.byteLength,
        filename,
        mimeType: audioOnly
          ? 'audio/mpeg'
          : resolvedExt === 'webm'
            ? 'video/webm'
            : 'video/mp4',
        telegramSizeOk: true,
      };

      if (result.sizeBytes <= MAX_CACHEABLE_VIDEO_BYTES) {
        downloadCache.set(cacheKey, {
          expiresAt: Date.now() + VIDEO_CACHE_TTL_MS,
          result,
        });
        while (downloadCache.size > MAX_VIDEO_CACHE_ENTRIES) {
          const oldestKey = downloadCache.keys().next().value;
          if (!oldestKey) break;
          downloadCache.delete(oldestKey);
        }
      }

      return result;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      inFlightDownloads.delete(cacheKey);
    }
  })();

  inFlightDownloads.set(cacheKey, task);
  return task;
}
