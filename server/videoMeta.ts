import { formatDurationMs, type VideoPlatform } from '../src/lib/soundcloudUrl.ts';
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
  '.ibytedtos.com',
  '.muscdn.com',
  '.cdninstagram.com',
];

export function isAllowedVideoThumbnailUrl(
  rawUrl: string | null | undefined
): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_VIDEO_THUMBNAIL_SUFFIXES.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
    );
  } catch {
    return false;
  }
}

export function getVideoPlatformLabel(platform: VideoPlatform): string {
  switch (platform) {
    case 'youtube':
      return 'YouTube';
    case 'facebook':
      return 'Facebook';
    case 'tiktok':
      return 'TikTok';
    case 'instagram':
      return 'Instagram';
  }
}

export function parseYtDlpVideoJson(
  payload: Record<string, unknown>,
  platform: VideoPlatform,
  fallbackUrl: string
): ResolvedVideo {
  const id =
    typeof payload.id === 'string' && payload.id.trim()
      ? payload.id.trim()
      : String(Date.now());
  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : `Vidéo ${getVideoPlatformLabel(platform)}`;
  const uploader =
    (typeof payload.uploader === 'string' && payload.uploader.trim()) ||
    (typeof payload.channel === 'string' && payload.channel.trim()) ||
    (typeof payload.creator === 'string' && payload.creator.trim()) ||
    getVideoPlatformLabel(platform);

  const durationSec = Number(payload.duration);
  const durationMs =
    Number.isFinite(durationSec) && durationSec > 0
      ? Math.round(durationSec * 1000)
      : 0;

  let thumbnailUrl: string | null = null;
  if (
    typeof payload.thumbnail === 'string' &&
    isAllowedVideoThumbnailUrl(payload.thumbnail)
  ) {
    thumbnailUrl = payload.thumbnail;
  } else if (Array.isArray(payload.thumbnails)) {
    const reversed = [...(payload.thumbnails as Array<{ url?: string }>)].reverse();
    for (const thumb of reversed) {
      if (isAllowedVideoThumbnailUrl(thumb?.url)) {
        thumbnailUrl = thumb.url as string;
        break;
      }
    }
  }

  const width = Number(payload.width);
  const height = Number(payload.height);
  const resolutionLabel =
    Number.isFinite(height) && height > 0
      ? `${height}p${Number.isFinite(width) && width > 0 ? ` (${width}×${height})` : ''}`
      : 'MP4 HD';

  const approxRaw =
    Number(payload.filesize_approx) || Number(payload.filesize) || 0;
  const filesizeApproxBytes =
    Number.isFinite(approxRaw) && approxRaw > 0 ? Math.round(approxRaw) : null;

  const webpageUrl =
    typeof payload.webpage_url === 'string' &&
    payload.webpage_url.startsWith('https://')
      ? payload.webpage_url
      : fallbackUrl;

  return {
    id,
    title,
    uploader,
    durationMs,
    permalinkUrl: webpageUrl,
    thumbnailUrl,
    platform,
    resolutionLabel,
    formatLabel: 'MP4 (H.264 / AAC)',
    filesizeApproxBytes,
  };
}

export function mapYtDlpErrorToFrench(
  rawError: string,
  platform: VideoPlatform
): string {
  const lower = rawError.toLowerCase();

  if (
    lower.includes('sign in to confirm') ||
    lower.includes('not a bot') ||
    lower.includes('confirm you’re not a bot')
  ) {
    return 'YouTube demande une vérification anti-bot depuis ce serveur cloud. Ajoutez YTDLP_COOKIES_B64 dans les secrets du serveur pour débloquer YouTube.';
  }

  if (
    lower.includes('empty media response') ||
    lower.includes('login required') ||
    lower.includes('requested content is not available') ||
    lower.includes('cookies')
  ) {
    return `${getVideoPlatformLabel(platform)} bloque l’accès anonyme à cette vidéo depuis le serveur. Vérifiez qu’elle est publique ou configurez YTDLP_COOKIES_B64.`;
  }

  if (
    lower.includes('larger than max-filesize') ||
    lower.includes('file is larger than max')
  ) {
    return 'Cette vidéo dépasse la limite de 60 Mo autorisée pour le traitement serveur.';
  }

  if (
    lower.includes('video unavailable') ||
    lower.includes('private video') ||
    lower.includes('has been removed') ||
    lower.includes('not available')
  ) {
    return `Cette vidéo ${getVideoPlatformLabel(platform)} est privée, supprimée ou indisponible.`;
  }

  if (lower.includes('http error 429') || lower.includes('rate limit')) {
    return `${getVideoPlatformLabel(platform)} limite temporairement les requêtes. Réessayez dans quelques instants.`;
  }

  return `Impossible d’extraire cette vidéo ${getVideoPlatformLabel(platform)}. Vérifiez que le lien est public et valide.`;
}

export function formatVideoTelegramCaption(video: ResolvedVideo): string {
  const lines = [
    `${video.uploader} — ${video.title}`,
    `Plateforme : ${getVideoPlatformLabel(video.platform)}`,
  ];
  if (video.durationMs > 0) {
    lines.push(`Durée : ${formatDurationMs(video.durationMs)}`);
  }
  if (video.permalinkUrl) {
    lines.push(video.permalinkUrl);
  }
  return lines.join('\n');
}
