import {
  formatDurationMs,
  isBlockedPublicHost,
  type VideoPlatform,
} from '../src/lib/soundcloudUrl.ts';
import type { ResolvedVideo } from '../src/types/bot.ts';

const ALLOWED_VIDEO_THUMBNAIL_SUFFIXES = [
  '.ytimg.com',
  '.ggpht.com',
  '.googleusercontent.com',
  '.fbcdn.net',
  '.fbsbx.com',
  '.tiktokcdn.com',
  '.tiktokcdn-us.com',
  '.tiktokcdn-eu.com',
  '.tiktokcdn-in.com',
  '.byteoversea.com',
  '.ttwstatic.com',
  '.ibytedtos.com',
  '.muscdn.com',
  '.cdninstagram.com',
];

export function isAllowedVideoThumbnailUrl(
  rawUrl: string | null | undefined,
  platform: VideoPlatform = 'youtube'
): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (isBlockedPublicHost(host)) return false;
    if (platform === 'generic') {
      return true;
    }
    return ALLOWED_VIDEO_THUMBNAIL_SUFFIXES.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
    );
  } catch {
    return false;
  }
}

export function getVideoPlatformLabel(
  platform: VideoPlatform,
  customLabel?: string
): string {
  switch (platform) {
    case 'youtube':
      return 'YouTube';
    case 'facebook':
      return 'Facebook';
    case 'tiktok':
      return 'TikTok';
    case 'instagram':
      return 'Instagram';
    case 'generic':
      return customLabel?.trim() || 'Vidéo Web';
  }
}

function deriveGenericPlatformLabel(
  payload: Record<string, unknown>,
  fallbackUrl: string
): string {
  const extractor =
    typeof payload.extractor_key === 'string' ? payload.extractor_key.trim() : '';
  if (extractor && extractor.toLowerCase() !== 'generic') {
    return extractor;
  }
  try {
    return new URL(fallbackUrl).hostname.replace(/^www\./i, '');
  } catch {
    return 'Vidéo Web';
  }
}

export function parseYtDlpVideoJson(
  payload: Record<string, unknown>,
  platform: VideoPlatform,
  fallbackUrl: string
): ResolvedVideo {
  const firstEntry =
    payload._type === 'playlist' &&
    Array.isArray(payload.entries) &&
    payload.entries.length > 0 &&
    payload.entries[0] &&
    typeof payload.entries[0] === 'object'
      ? (payload.entries[0] as Record<string, unknown>)
      : null;

  const effective: Record<string, unknown> = firstEntry
    ? {
        ...payload,
        ...firstEntry,
        title:
          (typeof firstEntry.title === 'string' && firstEntry.title.trim()) ||
          payload.title,
        uploader:
          (typeof firstEntry.uploader === 'string' && firstEntry.uploader.trim()) ||
          payload.uploader,
        webpage_url:
          (typeof firstEntry.webpage_url === 'string' &&
            firstEntry.webpage_url.trim()) ||
          payload.webpage_url,
      }
    : payload;

  const platformLabel =
    platform === 'generic'
      ? deriveGenericPlatformLabel(effective, fallbackUrl)
      : getVideoPlatformLabel(platform);

  const id =
    typeof effective.id === 'string' && effective.id.trim()
      ? effective.id.trim()
      : String(Date.now());
  const title =
    typeof effective.title === 'string' && effective.title.trim()
      ? effective.title.trim()
      : `Vidéo ${platformLabel}`;
  const uploader =
    (typeof effective.uploader === 'string' && effective.uploader.trim()) ||
    (typeof effective.channel === 'string' && effective.channel.trim()) ||
    (typeof effective.creator === 'string' && effective.creator.trim()) ||
    platformLabel;

  const durationSec = Number(effective.duration);
  const durationMs =
    Number.isFinite(durationSec) && durationSec > 0
      ? Math.round(durationSec * 1000)
      : 0;

  let thumbnailUrl: string | null = null;
  if (
    typeof effective.thumbnail === 'string' &&
    isAllowedVideoThumbnailUrl(effective.thumbnail, platform)
  ) {
    thumbnailUrl = effective.thumbnail;
  } else if (Array.isArray(effective.thumbnails)) {
    const reversed = [...(effective.thumbnails as Array<{ url?: string }>)].reverse();
    for (const thumb of reversed) {
      if (isAllowedVideoThumbnailUrl(thumb?.url, platform)) {
        thumbnailUrl = thumb.url as string;
        break;
      }
    }
  }

  const width = Number(effective.width);
  const height = Number(effective.height);
  const resolutionLabel =
    Number.isFinite(height) && height > 0
      ? `${height}p${Number.isFinite(width) && width > 0 ? ` (${width}×${height})` : ''}`
      : 'MP4 HD';

  const approxRaw =
    Number(effective.filesize_approx) || Number(effective.filesize) || 0;
  const filesizeApproxBytes =
    Number.isFinite(approxRaw) && approxRaw > 0 ? Math.round(approxRaw) : null;

  const webpageUrl =
    typeof effective.webpage_url === 'string' &&
    (effective.webpage_url.startsWith('https://') ||
      effective.webpage_url.startsWith('http://'))
      ? effective.webpage_url
      : fallbackUrl;

  return {
    id,
    title,
    uploader,
    durationMs,
    permalinkUrl: webpageUrl,
    thumbnailUrl,
    platform,
    platformLabel,
    resolutionLabel,
    formatLabel: 'MP4 (H.264 / AAC)',
    filesizeApproxBytes,
  };
}

export type DownloadFailureCode =
  | 'protected'
  | 'unavailable'
  | 'unsupported'
  | 'too_big'
  | 'generic';

export class DownloadFailure extends Error {
  readonly code: DownloadFailureCode;
  readonly userMessage: string;
  readonly technical: string;

  constructor(
    code: DownloadFailureCode,
    userMessage: string,
    technical = ''
  ) {
    super(userMessage);
    this.name = 'DownloadFailure';
    this.code = code;
    this.userMessage = userMessage;
    this.technical = technical;
  }
}

export const MSG_PROTECTED =
  "Cet épisode est protégé par TikTok (code 203009) et n'est pas accessible sans session connectée.\n\n" +
  'Vous pouvez :\n' +
  "• envoyer le lien d'une vidéo ou d'une playlist TikTok publique ;\n" +
  "• ou demander à l'administrateur du bot de configurer la session de son compte.";

export const MSG_PROTECTED_COOKIES_FAILED =
  'Cet épisode reste inaccessible (code 203009) même avec la session configurée. ' +
  "Les cookies sont peut-être expirés, ou l'épisode n'est pas disponible pour ce compte.\n\n" +
  'Essayez avec un lien de vidéo TikTok publique.';

export const MSG_SHORT_DRAMA_WEB_RESTRICTED =
  'Cet épisode appartient à un TikTok Short Drama dont TikTok restreint le flux vidéo sur le web (lisible uniquement dans l’application TikTok ou via une session autorisée).';

export const MSG_SHORT_DRAMA_WEB_RESTRICTED_COOKIES_FAILED =
  'Cet épisode appartient à un TikTok Short Drama et aucun flux vidéo web n’est exposé même avec la session configurée (disponible uniquement dans l’application TikTok).';

export const MSG_TOO_BIG =
  "Le fichier dépasse la limite d'envoi de Telegram (50 Mo).";

export const MSG_UNAVAILABLE =
  'Cette vidéo est introuvable, privée ou supprimée.';

export const MSG_GENERIC =
  'Échec du téléchargement. Vérifiez le lien et réessayez.';

export interface ClassifyYtDlpOptions {
  isTikTokDrama?: boolean;
}

export function classifyYtDlpError(
  rawError: string,
  platform: VideoPlatform,
  cookiesInUse = false,
  options?: ClassifyYtDlpOptions
): DownloadFailure {
  const lower = rawError.toLowerCase();

  if (rawError.includes('203009') || lower.includes('short drama')) {
    const msg = cookiesInUse ? MSG_PROTECTED_COOKIES_FAILED : MSG_PROTECTED;
    return new DownloadFailure('protected', msg, rawError);
  }

  if (
    lower.includes('sign in to confirm') ||
    lower.includes('not a bot') ||
    lower.includes('confirm you’re not a bot')
  ) {
    return new DownloadFailure(
      'protected',
      'YouTube demande temporairement une vérification anti-bot depuis ce serveur. Réessayez plus tard ou envoyez un autre lien vidéo public.',
      rawError
    );
  }

  if (
    lower.includes('empty media response') ||
    lower.includes('login required') ||
    lower.includes('only works when logged-in') ||
    lower.includes('confirm your age') ||
    lower.includes('age-restricted') ||
    lower.includes('requested content is not available') ||
    lower.includes('cookies')
  ) {
    return new DownloadFailure(
      'protected',
      `${getVideoPlatformLabel(platform)} bloque l’accès anonyme à cette vidéo depuis le serveur. Vérifiez qu’elle est publique.`,
      rawError
    );
  }

  if (
    lower.includes('ffmpeg is not installed') ||
    lower.includes('ffprobe and ffmpeg not found')
  ) {
    return new DownloadFailure(
      'generic',
      'Le convertisseur média (ffmpeg) est manquant sur ce serveur.',
      rawError
    );
  }

  if (
    lower.includes('larger than max-filesize') ||
    lower.includes('file is larger than max')
  ) {
    return new DownloadFailure(
      'too_big',
      'Le serveur distant a refusé le téléchargement de ce fichier en raison de sa taille.',
      rawError
    );
  }

  if (
    lower.includes('video unavailable') ||
    lower.includes('private video') ||
    lower.includes('has been removed') ||
    lower.includes('not available')
  ) {
    return new DownloadFailure(
      'unavailable',
      `Cette vidéo ${getVideoPlatformLabel(platform)} est privée, supprimée ou indisponible.`,
      rawError
    );
  }

  if (
    lower.includes('unsupported url') ||
    lower.includes('no video formats found') ||
    lower.includes('no media') ||
    lower.includes('unable to extract')
  ) {
    if (platform === 'tiktok' && options?.isTikTokDrama) {
      return new DownloadFailure(
        'protected',
        cookiesInUse
          ? MSG_SHORT_DRAMA_WEB_RESTRICTED_COOKIES_FAILED
          : MSG_SHORT_DRAMA_WEB_RESTRICTED,
        rawError
      );
    }
    return new DownloadFailure(
      'unsupported',
      'Aucune vidéo publique téléchargeable n’a été détectée sur cette page web.',
      rawError
    );
  }

  if (lower.includes('http error 429') || lower.includes('rate limit') || lower.includes('too many requests')) {
    return new DownloadFailure(
      'generic',
      `${getVideoPlatformLabel(platform)} limite temporairement les requêtes. Réessayez dans quelques instants.`,
      rawError
    );
  }

  if (lower.includes('timed out') || lower.includes('timeout')) {
    return new DownloadFailure(
      'generic',
      'Le serveur distant a mis trop de temps à répondre. Réessayez dans quelques instants.',
      rawError
    );
  }

  if (lower.includes('http error 403') || lower.includes('http error 404')) {
    return new DownloadFailure(
      'unavailable',
      'Ce site web a refusé l’accès (403/404) ou cette page est introuvable.',
      rawError
    );
  }

  if (platform === 'tiktok' && options?.isTikTokDrama) {
    return new DownloadFailure(
      'protected',
      cookiesInUse
        ? MSG_SHORT_DRAMA_WEB_RESTRICTED_COOKIES_FAILED
        : MSG_SHORT_DRAMA_WEB_RESTRICTED,
      rawError
    );
  }

  return new DownloadFailure(
    'generic',
    platform === 'generic'
      ? 'Impossible d’extraire une vidéo depuis ce lien. Vérifiez que la page contient une vidéo publique accessible.'
      : `Impossible d’extraire cette vidéo ${getVideoPlatformLabel(platform)}. Vérifiez que le lien est public et valide.`,
    rawError
  );
}

export function mapYtDlpErrorToFrench(
  rawError: string,
  platform: VideoPlatform,
  cookiesInUse = false,
  options?: ClassifyYtDlpOptions
): string {
  return classifyYtDlpError(rawError, platform, cookiesInUse, options).userMessage;
}

export function formatVideoTelegramCaption(video: ResolvedVideo): string {
  const lines = [
    `${video.uploader} — ${video.title}`,
    `Plateforme : ${getVideoPlatformLabel(video.platform, video.platformLabel)}`,
  ];
  if (video.durationMs > 0) {
    lines.push(`Durée : ${formatDurationMs(video.durationMs)}`);
  }
  if (video.permalinkUrl) {
    lines.push(video.permalinkUrl);
  }
  return lines.join('\n');
}
