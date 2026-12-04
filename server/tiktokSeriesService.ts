import dns from 'node:dns/promises';
import {
  isBlockedIpLiteral,
  isBlockedPublicHost,
  parseAndValidateMediaUrl,
} from '../src/lib/soundcloudUrl.ts';
import type {
  ResolvedVideo,
  VideoSeriesEpisode,
  VideoSeriesInfo,
} from '../src/types/bot.ts';
import {
  classifyYtDlpError,
  DownloadFailure,
  isAllowedVideoThumbnailUrl,
  MSG_SHORT_DRAMA_WEB_RESTRICTED,
} from './videoMeta.ts';

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const ALLOWED_TIKTOK_REDIRECT_HOSTS = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'm.tiktok.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
  'tiktokv.com',
  'www.tiktokv.com',
]);

async function assertPublicTikTokHost(targetUrl: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error('URL TikTok invalide.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Protocole URL non autorisé.');
  }
  const host = parsed.hostname.toLowerCase();
  if (isBlockedPublicHost(host) || !ALLOWED_TIKTOK_REDIRECT_HOSTS.has(host)) {
    throw new Error('Hôte TikTok non autorisé.');
  }
  const records = await dns.lookup(host, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`Impossible de joindre ${host}.`);
  }
  for (const rec of records) {
    if (isBlockedIpLiteral(rec.address)) {
      throw new Error('Adresse IP privée ou locale bloquée.');
    }
  }
}

export async function resolveSafeTikTokRedirects(
  rawUrl: string
): Promise<string> {
  let current = rawUrl;

  for (let hop = 0; hop < 6; hop += 1) {
    await assertPublicTikTokHost(current);
    const res = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': DESKTOP_USER_AGENT,
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(12000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) break;
      const nextUrl = new URL(location, current).toString();
      await assertPublicTikTokHost(nextUrl);
      current = nextUrl;
      continue;
    }

    return current;
  }

  return current;
}

export function extractTikTokVideoIdFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(/\/video\/(\d{6,25})/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function extractTikTokHandleFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(/^\/@([^/?#]+)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function parseTikTokUniversalScope(
  html: string
): Record<string, unknown> | null {
  const match = html.match(
    /<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/
  );
  if (!match?.[1]) return null;
  try {
    const parsed = JSON.parse(match[1]) as Record<string, unknown>;
    const scope = parsed.__DEFAULT_SCOPE__;
    if (!scope || typeof scope !== 'object') return null;
    return scope as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface TikTokHtmlSeriesHints {
  statusCode: number | null;
  statusMsg: string | null;
  videoId: string | null;
  creatorHandle: string | null;
  playlistId: string | null;
  dramaId: string | null;
  dramaName: string | null;
  episodeNumber: number | null;
  itemStruct: Record<string, unknown> | null;
}

export function extractTikTokSeriesHintsFromHtml(
  html: string,
  fallbackUrl: string
): TikTokHtmlSeriesHints {
  const scope = parseTikTokUniversalScope(html);
  const videoDetail = scope?.['webapp.video-detail'] as
    | Record<string, unknown>
    | undefined;

  const statusCodeRaw = Number(videoDetail?.statusCode);
  const statusCode = Number.isFinite(statusCodeRaw) ? statusCodeRaw : null;
  const statusMsg =
    typeof videoDetail?.statusMsg === 'string' ? videoDetail.statusMsg : null;

  const itemInfo = videoDetail?.itemInfo as Record<string, unknown> | undefined;
  const itemStruct =
    itemInfo?.itemStruct && typeof itemInfo.itemStruct === 'object'
      ? (itemInfo.itemStruct as Record<string, unknown>)
      : null;

  const author =
    itemStruct?.author && typeof itemStruct.author === 'object'
      ? (itemStruct.author as Record<string, unknown>)
      : null;
  const creatorHandle =
    (typeof author?.uniqueId === 'string' && author.uniqueId.trim()) ||
    extractTikTokHandleFromUrl(fallbackUrl);

  const videoId =
    (typeof itemStruct?.id === 'string' && itemStruct.id.trim()) ||
    extractTikTokVideoIdFromUrl(fallbackUrl);

  const playlistIdRaw =
    typeof itemStruct?.playlistId === 'string' && /^\d{5,30}$/.test(itemStruct.playlistId.trim())
      ? itemStruct.playlistId.trim()
      : typeof (itemStruct?.mixInfo as Record<string, unknown> | undefined)?.id === 'string'
        ? String((itemStruct?.mixInfo as Record<string, unknown>).id).trim()
        : null;

  const dramaInfo =
    itemStruct?.dramaInfo && typeof itemStruct.dramaInfo === 'object'
      ? (itemStruct.dramaInfo as Record<string, unknown>)
      : null;
  const dramaId =
    typeof dramaInfo?.dramaID === 'string' && /^\d{5,30}$/.test(dramaInfo.dramaID.trim())
      ? dramaInfo.dramaID.trim()
      : null;
  const dramaName =
    typeof dramaInfo?.dramaName === 'string' && dramaInfo.dramaName.trim()
      ? dramaInfo.dramaName.trim()
      : null;
  const dramaVideoData =
    dramaInfo?.DramaVideoData && typeof dramaInfo.DramaVideoData === 'object'
      ? (dramaInfo.DramaVideoData as Record<string, unknown>)
      : null;
  const epNumRaw = Number(dramaVideoData?.EpisodeNumber);
  const episodeNumber =
    Number.isFinite(epNumRaw) && epNumRaw > 0 ? Math.floor(epNumRaw) : null;

  return {
    statusCode,
    statusMsg,
    videoId,
    creatorHandle,
    playlistId: playlistIdRaw,
    dramaId,
    dramaName,
    episodeNumber,
    itemStruct,
  };
}

export function itemHasPlayableWebVideo(
  item: Record<string, unknown> | null | undefined
): boolean {
  if (!item || typeof item !== 'object') return false;
  const video =
    item.video && typeof item.video === 'object'
      ? (item.video as Record<string, unknown>)
      : null;
  if (!video) return false;

  if (typeof video.playAddr === 'string' && video.playAddr.trim().startsWith('http')) {
    return true;
  }

  const playAddrStruct =
    video.PlayAddrStruct && typeof video.PlayAddrStruct === 'object'
      ? (video.PlayAddrStruct as Record<string, unknown>)
      : null;
  if (
    Array.isArray(playAddrStruct?.UrlList) &&
    playAddrStruct.UrlList.some((u) => typeof u === 'string' && u.trim().startsWith('http'))
  ) {
    return true;
  }

  if (Array.isArray(video.bitrateInfo)) {
    for (const entry of video.bitrateInfo) {
      if (!entry || typeof entry !== 'object') continue;
      const playAddr = (entry as Record<string, unknown>).PlayAddr;
      if (playAddr && typeof playAddr === 'object') {
        const urls = (playAddr as Record<string, unknown>).UrlList;
        if (
          Array.isArray(urls) &&
          urls.some((u) => typeof u === 'string' && u.trim().startsWith('http'))
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

function pickTikTokThumb(
  rawVideo: Record<string, unknown> | undefined,
  rawCoverObj?: Record<string, unknown>
): string | null {
  const candidates: Array<unknown> = [
    rawVideo?.cover,
    rawVideo?.originCover,
    rawVideo?.dynamicCover,
  ];
  if (rawCoverObj) {
    const urlList =
      (Array.isArray(rawCoverObj.urlList) ? rawCoverObj.urlList : null) ||
      (Array.isArray(rawCoverObj.UrlList) ? rawCoverObj.UrlList : null);
    if (urlList) {
      candidates.push(...urlList);
    }
  }

  for (const cand of candidates) {
    if (typeof cand === 'string' && isAllowedVideoThumbnailUrl(cand, 'tiktok')) {
      return cand;
    }
  }
  return null;
}

export function buildTikTokSeriesFromItems(params: {
  id: string;
  title: string;
  creator: string;
  creatorHandle: string | null;
  seriesUrl: string;
  coverUrl: string | null;
  kind: 'tiktok_playlist' | 'tiktok_drama';
  items: Array<Record<string, unknown>>;
  currentVideoId: string | null;
  totalEpisodesHint?: number | null;
}): VideoSeriesInfo {
  const seenIds = new Set<string>();
  const episodes: VideoSeriesEpisode[] = [];

  for (const raw of params.items) {
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const authorObj =
      raw.author && typeof raw.author === 'object'
        ? (raw.author as Record<string, unknown>)
        : null;
    const epHandle =
      (typeof authorObj?.uniqueId === 'string' && authorObj.uniqueId.trim()) ||
      params.creatorHandle ||
      '_';

    const videoObj =
      raw.video && typeof raw.video === 'object'
        ? (raw.video as Record<string, unknown>)
        : undefined;
    const durationSec = Number(videoObj?.duration);
    const durationMs =
      Number.isFinite(durationSec) && durationSec > 0
        ? Math.round(durationSec * 1000)
        : 0;

    const dramaInfo =
      raw.dramaInfo && typeof raw.dramaInfo === 'object'
        ? (raw.dramaInfo as Record<string, unknown>)
        : null;
    const dramaVideoData =
      dramaInfo?.DramaVideoData && typeof dramaInfo.DramaVideoData === 'object'
        ? (dramaInfo.DramaVideoData as Record<string, unknown>)
        : null;
    const epNumRaw = Number(dramaVideoData?.EpisodeNumber);
    const episodeNumber =
      Number.isFinite(epNumRaw) && epNumRaw > 0 ? Math.floor(epNumRaw) : null;

    const desc = typeof raw.desc === 'string' ? raw.desc.trim() : '';
    const translatedDesc =
      typeof dramaVideoData?.TranslatedDescription === 'string'
        ? dramaVideoData.TranslatedDescription.trim()
        : '';

    const index = episodes.length + 1;
    const title =
      desc ||
      translatedDesc ||
      (episodeNumber ? `Épisode ${episodeNumber}` : `Épisode ${index}`);

    const permalinkUrl = `https://www.tiktok.com/@${encodeURIComponent(epHandle)}/video/${id}`;
    const isCurrentEpisode = Boolean(params.currentVideoId && id === params.currentVideoId);

    episodes.push({
      index,
      id,
      title,
      durationMs,
      permalinkUrl,
      thumbnailUrl: pickTikTokThumb(videoObj) ?? params.coverUrl,
      episodeNumber,
      isCurrentEpisode,
      isPreviewOnly: Boolean(dramaVideoData?.IsPreview),
    });
  }

  const currentIdx =
    episodes.find((ep) => ep.isCurrentEpisode)?.index ?? null;
  const webStreamRestricted =
    params.kind === 'tiktok_drama' &&
    params.items.length > 0 &&
    !params.items.some((item) => itemHasPlayableWebVideo(item));

  return {
    id: params.id,
    title: params.title,
    creator: params.creator,
    creatorHandle: params.creatorHandle,
    seriesUrl: params.seriesUrl,
    coverUrl: params.coverUrl ?? episodes[0]?.thumbnailUrl ?? null,
    kind: params.kind,
    totalEpisodes: Math.max(episodes.length, params.totalEpisodesHint ?? 0),
    currentEpisodeIndex: currentIdx,
    episodes,
    ...(webStreamRestricted ? { webStreamRestricted: true } : {}),
  };
}

async function fetchTikTokTextWithRetry(
  url: string,
  headers: Record<string, string>
): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const text = await res.text();
        if (text) return text;
      }
    } catch {
      // Retry transient network timeout/reset once
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  return null;
}

async function fetchTikTokJson(
  url: string,
  referer = 'https://www.tiktok.com/'
): Promise<Record<string, unknown> | null> {
  const text = await fetchTikTokTextWithRetry(url, {
    'User-Agent': DESKTOP_USER_AGENT,
    Referer: referer,
    'Accept-Language': 'en-US,en;q=0.9,fr;q=0.8',
  });
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function fetchTikTokMixSeries(
  mixId: string,
  currentVideoId: string | null,
  fallbackHandle: string | null
): Promise<VideoSeriesInfo | null> {
  if (!/^\d{5,30}$/.test(mixId)) return null;

  const detailUrl = `https://www.tiktok.com/api/mix/detail/?aid=1988&mixId=${encodeURIComponent(mixId)}&language=en&app_language=en`;
  const detailJson = await fetchTikTokJson(detailUrl);
  const mixInfo =
    detailJson?.mixInfo && typeof detailJson.mixInfo === 'object'
      ? (detailJson.mixInfo as Record<string, unknown>)
      : null;

  const creatorObj =
    mixInfo?.creator && typeof mixInfo.creator === 'object'
      ? (mixInfo.creator as Record<string, unknown>)
      : null;
  const creatorHandle =
    (typeof creatorObj?.uniqueId === 'string' && creatorObj.uniqueId.trim()) ||
    fallbackHandle;
  const creatorName =
    (typeof creatorObj?.nickname === 'string' && creatorObj.nickname.trim()) ||
    (creatorHandle ? `@${creatorHandle}` : 'TikTok');
  const title =
    (typeof mixInfo?.name === 'string' && mixInfo.name.trim()) ||
    `Série TikTok (${mixId})`;
  const coverUrl =
    typeof mixInfo?.cover === 'string' &&
    isAllowedVideoThumbnailUrl(mixInfo.cover, 'tiktok')
      ? mixInfo.cover
      : null;
  const totalHintRaw = Number(mixInfo?.videoCount);
  const totalHint =
    Number.isFinite(totalHintRaw) && totalHintRaw > 0 ? totalHintRaw : null;

  const allItems: Array<Record<string, unknown>> = [];
  let cursor = '0';

  for (let page = 0; page < 100; page += 1) {
    const listUrl = `https://www.tiktok.com/api/mix/item_list/?aid=1988&mixId=${encodeURIComponent(mixId)}&count=30&cursor=${encodeURIComponent(cursor)}`;
    const listJson = await fetchTikTokJson(listUrl);
    const items = Array.isArray(listJson?.itemList)
      ? (listJson.itemList as Array<Record<string, unknown>>)
      : [];
    if (items.length === 0) break;
    allItems.push(...items);

    const hasMore = Boolean(listJson?.hasMore);
    const nextCursor =
      listJson?.cursor !== undefined && listJson?.cursor !== null
        ? String(listJson.cursor)
        : '';
    if (!hasMore || !nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  }

  if (allItems.length === 0) return null;

  const firstHandle =
    creatorHandle ||
    (typeof (allItems[0]?.author as Record<string, unknown> | undefined)?.uniqueId === 'string'
      ? String((allItems[0].author as Record<string, unknown>).uniqueId)
      : '_');

  const safeSlug = encodeURIComponent(title.replace(/\s+/g, '-'));
  const seriesUrl = `https://www.tiktok.com/@${encodeURIComponent(firstHandle)}/playlist/${safeSlug}-${mixId}`;

  return buildTikTokSeriesFromItems({
    id: mixId,
    title,
    creator: creatorName,
    creatorHandle: firstHandle,
    seriesUrl,
    coverUrl,
    kind: 'tiktok_playlist',
    items: allItems,
    currentVideoId,
    totalEpisodesHint: totalHint,
  });
}

export async function fetchTikTokDramaSeries(
  dramaId: string,
  currentVideoId: string | null,
  fallbackHandle: string | null
): Promise<VideoSeriesInfo | null> {
  if (!/^\d{5,30}$/.test(dramaId)) return null;

  const detailUrl = `https://www.tiktok.com/api/drama/detail/?aid=1988&language=en&region=GB&dramaID=${encodeURIComponent(dramaId)}`;
  const detailJson = await fetchTikTokJson(detailUrl, 'https://www.tiktok.com/shortdrama');
  const dramaInfo =
    detailJson?.dramaInfo && typeof detailJson.dramaInfo === 'object'
      ? (detailJson.dramaInfo as Record<string, unknown>)
      : null;

  const authorWrap =
    dramaInfo?.author && typeof dramaInfo.author === 'object'
      ? (dramaInfo.author as Record<string, unknown>)
      : null;
  const userObj =
    authorWrap?.user && typeof authorWrap.user === 'object'
      ? (authorWrap.user as Record<string, unknown>)
      : null;

  const allItems: Array<Record<string, unknown>> = [];
  let cursor = '0';

  for (let page = 0; page < 50; page += 1) {
    const epUrl = `https://www.tiktok.com/api/drama/episode/item_list/?aid=1988&language=en&region=GB&storeRegion=GB&dramaID=${encodeURIComponent(dramaId)}&cursor=${encodeURIComponent(cursor)}&count=100`;
    const epJson = await fetchTikTokJson(epUrl, 'https://www.tiktok.com/shortdrama');
    const items = Array.isArray(epJson?.itemList)
      ? (epJson.itemList as Array<Record<string, unknown>>)
      : [];
    if (items.length === 0) break;
    allItems.push(...items);

    const hasMore = Boolean(epJson?.hasMore);
    const nextCursor =
      epJson?.cursor !== undefined && epJson?.cursor !== null
        ? String(epJson.cursor)
        : '';
    if (!hasMore || !nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  }

  if (allItems.length === 0) return null;

  const firstEp = allItems[0];
  const firstDrama =
    firstEp?.dramaInfo && typeof firstEp.dramaInfo === 'object'
      ? (firstEp.dramaInfo as Record<string, unknown>)
      : null;
  const firstAuthor =
    firstEp?.author && typeof firstEp.author === 'object'
      ? (firstEp.author as Record<string, unknown>)
      : null;

  const title =
    (typeof dramaInfo?.dramaName === 'string' && dramaInfo.dramaName.trim()) ||
    (typeof firstDrama?.dramaName === 'string' && firstDrama.dramaName.trim()) ||
    `Série Short Drama (${dramaId})`;
  const creatorHandle =
    (typeof userObj?.uniqueId === 'string' && userObj.uniqueId.trim()) ||
    (typeof firstAuthor?.uniqueId === 'string' && firstAuthor.uniqueId.trim()) ||
    fallbackHandle;
  const creatorName =
    (typeof userObj?.nickname === 'string' && userObj.nickname.trim()) ||
    (typeof firstAuthor?.nickname === 'string' && firstAuthor.nickname.trim()) ||
    (creatorHandle ? `@${creatorHandle}` : 'TikTok Short Drama');
  const coverUrl = pickTikTokThumb(
    undefined,
    (dramaInfo?.cover as Record<string, unknown> | undefined) ||
      (firstDrama?.cover as Record<string, unknown> | undefined)
  );
  const totalHintRaw = Number(
    dramaInfo?.numVideos ?? firstDrama?.numVideos ?? allItems.length
  );
  const totalHint =
    Number.isFinite(totalHintRaw) && totalHintRaw > 0 ? totalHintRaw : null;

  return buildTikTokSeriesFromItems({
    id: dramaId,
    title,
    creator: creatorName,
    creatorHandle,
    seriesUrl: `https://www.tiktok.com/shortdrama/episode/${dramaId}/1`,
    coverUrl,
    kind: 'tiktok_drama',
    items: allItems,
    currentVideoId,
    totalEpisodesHint: totalHint,
  });
}

async function fetchTikTokCollectionSeries(
  collectionId: string,
  fallbackHandle: string | null,
  seriesUrl: string
): Promise<VideoSeriesInfo | null> {
  if (!/^\d{5,30}$/.test(collectionId)) return null;

  const allItems: Array<Record<string, unknown>> = [];
  let cursor = 0;

  for (let page = 0; page < 50; page += 1) {
    const apiUrl = `https://www.tiktok.com/api/collection/item_list/?aid=1988&collectionId=${encodeURIComponent(collectionId)}&count=30&cursor=${cursor}&sourceType=113`;
    const json = await fetchTikTokJson(apiUrl);
    const items = Array.isArray(json?.itemList)
      ? (json.itemList as Array<Record<string, unknown>>)
      : [];
    if (items.length === 0) break;
    allItems.push(...items);
    if (!json?.hasMore) break;
    cursor += 30;
  }

  if (allItems.length === 0) return null;

  return buildTikTokSeriesFromItems({
    id: collectionId,
    title: fallbackHandle
      ? `Collection @${fallbackHandle}`
      : `Collection TikTok (${collectionId})`,
    creator: fallbackHandle ? `@${fallbackHandle}` : 'TikTok',
    creatorHandle: fallbackHandle,
    seriesUrl,
    coverUrl: null,
    kind: 'tiktok_playlist',
    items: allItems,
    currentVideoId: null,
    totalEpisodesHint: allItems.length,
  });
}

async function findDramaForVideoByCreator(
  handle: string,
  videoId: string
): Promise<VideoSeriesInfo | null> {
  const cleanHandle = handle.replace(/^@/, '').trim();
  if (!cleanHandle) return null;

  const profileUrl = `https://www.tiktok.com/@${encodeURIComponent(cleanHandle)}`;
  const html = await fetchTikTokTextWithRetry(profileUrl, {
    'User-Agent': DESKTOP_USER_AGENT,
    'Accept-Language': 'en-US,en;q=0.9,fr;q=0.8',
  });
  if (!html) return null;
  const scope = parseTikTokUniversalScope(html);
  const userDetail = scope?.['webapp.user-detail'] as
    | Record<string, unknown>
    | undefined;
  const userInfo = userDetail?.userInfo as Record<string, unknown> | undefined;
  const user = userInfo?.user as Record<string, unknown> | undefined;
  const secUid = typeof user?.secUid === 'string' ? user.secUid.trim() : '';
  if (!secUid) return null;

  let cursor = '0';
  for (let page = 0; page < 3; page += 1) {
    const dramaListUrl = `https://www.tiktok.com/api/drama/user/drama_list/?aid=1988&language=en&region=GB&storeRegion=GB&secUid=${encodeURIComponent(secUid)}&count=20&cursor=${encodeURIComponent(cursor)}`;
    const json = await fetchTikTokJson(dramaListUrl, profileUrl);
    const dramas = Array.isArray(json?.dramaList)
      ? (json.dramaList as Array<Record<string, unknown>>)
      : [];
    for (const d of dramas) {
      const dramaId = typeof d.dramaID === 'string' ? d.dramaID.trim() : '';
      if (!dramaId) continue;
      const series = await fetchTikTokDramaSeries(dramaId, videoId, cleanHandle);
      if (series && series.episodes.some((ep) => ep.id === videoId)) {
        return series;
      }
    }
    if (!json?.hasMore || !json?.cursor) break;
    cursor = String(json.cursor);
  }

  return null;
}

export interface TikTokSeriesResolution {
  resolvedCanonicalUrl: string;
  series: VideoSeriesInfo | null;
  fallbackVideoMeta?: ResolvedVideo;
  restrictedDramaError?: string;
  restrictedDramaStatusCode?: number;
}

const SERIES_CACHE_TTL_MS = 60_000;
const seriesResolutionCache = new Map<
  string,
  { expiresAt: number; result: TikTokSeriesResolution }
>();

function cacheSeriesResolution(
  cacheKey: string,
  result: TikTokSeriesResolution
): TikTokSeriesResolution {
  if (result.series || result.restrictedDramaStatusCode === 203009) {
    seriesResolutionCache.set(cacheKey, {
      expiresAt: Date.now() + SERIES_CACHE_TTL_MS,
      result,
    });
    while (seriesResolutionCache.size > 16) {
      const oldestKey = seriesResolutionCache.keys().next().value;
      if (!oldestKey) break;
      seriesResolutionCache.delete(oldestKey);
    }
  }
  return result;
}

function buildFallbackVideoFromSeries(
  series: VideoSeriesInfo,
  targetUrl: string,
  currentItemPlayable = !series.webStreamRestricted
): ResolvedVideo {
  const activeEpisode =
    (series.currentEpisodeIndex
      ? series.episodes.find((ep) => ep.index === series.currentEpisodeIndex)
      : undefined) || series.episodes[0];

  return {
    id: activeEpisode?.id || series.id,
    title: activeEpisode?.title || series.title,
    uploader: series.creator,
    durationMs: activeEpisode?.durationMs || 0,
    permalinkUrl: activeEpisode?.permalinkUrl || targetUrl,
    thumbnailUrl: activeEpisode?.thumbnailUrl || series.coverUrl,
    platform: 'tiktok',
    platformLabel: 'TikTok',
    resolutionLabel: `${series.totalEpisodes} épisodes`,
    formatLabel: 'MP4 (H.264 / AAC)',
    filesizeApproxBytes: null,
    series,
    ...(series.kind === 'tiktok_drama' && !currentItemPlayable
      ? { streamUnavailableReason: MSG_SHORT_DRAMA_WEB_RESTRICTED }
      : {}),
  };
}

export async function resolveTikTokSeriesForUrl(
  rawUrl: string
): Promise<TikTokSeriesResolution> {
  const initialValidation = parseAndValidateMediaUrl(rawUrl);
  if (!initialValidation.valid || initialValidation.platform !== 'tiktok') {
    return { resolvedCanonicalUrl: rawUrl, series: null };
  }

  const cached = seriesResolutionCache.get(initialValidation.url);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const canonicalUrl = initialValidation.isShortLink
    ? await resolveSafeTikTokRedirects(initialValidation.url)
    : initialValidation.url;

  const revalidated = parseAndValidateMediaUrl(canonicalUrl);
  const workingUrl = revalidated.valid ? revalidated.url : canonicalUrl;
  const resourceType = revalidated.valid
    ? revalidated.tiktokResourceType
    : initialValidation.tiktokResourceType;
  const directSeriesId = revalidated.valid
    ? revalidated.tiktokSeriesId
    : initialValidation.tiktokSeriesId;

  const handle = extractTikTokHandleFromUrl(workingUrl);
  const videoId = extractTikTokVideoIdFromUrl(workingUrl);

  // 1. Direct playlist / collection / shortdrama URL
  if (resourceType === 'playlist' && directSeriesId) {
    const series = await fetchTikTokMixSeries(directSeriesId, null, handle);
    if (!series) {
      throw new Error(
        'Impossible de lire les épisodes de cette playlist TikTok (privée ou vide).'
      );
    }
    return {
      resolvedCanonicalUrl: workingUrl,
      series,
      fallbackVideoMeta: buildFallbackVideoFromSeries(series, workingUrl),
    };
  }

  if (resourceType === 'collection' && directSeriesId) {
    const series = await fetchTikTokCollectionSeries(
      directSeriesId,
      handle,
      workingUrl
    );
    if (!series) {
      throw new DownloadFailure(
        'unavailable',
        'Impossible de lire cette collection TikTok (privée ou protégée).',
        `Collection TikTok inaccessible: ${directSeriesId}`
      );
    }
    return {
      resolvedCanonicalUrl: workingUrl,
      series,
      fallbackVideoMeta: buildFallbackVideoFromSeries(series, workingUrl),
    };
  }

  if (resourceType === 'shortdrama' && directSeriesId) {
    const series = await fetchTikTokDramaSeries(directSeriesId, null, handle);
    if (!series) {
      throw new DownloadFailure(
        'protected',
        'Impossible de lire les épisodes de ce Short Drama TikTok.',
        `Short Drama inaccessible: ${directSeriesId}`
      );
    }
    return {
      resolvedCanonicalUrl: workingUrl,
      series,
      fallbackVideoMeta: buildFallbackVideoFromSeries(series, workingUrl),
    };
  }

  // 2. Single TikTok episode URL -> inspect HTML for playlistId or dramaInfo
  try {
    await assertPublicTikTokHost(workingUrl);
    const html = await fetchTikTokTextWithRetry(workingUrl, {
      'User-Agent': DESKTOP_USER_AGENT,
      'Accept-Language': 'en-US,en;q=0.9,fr;q=0.8',
    });

    if (html) {
      const hints = extractTikTokSeriesHintsFromHtml(html, workingUrl);

      if (hints.playlistId) {
        const series = await fetchTikTokMixSeries(
          hints.playlistId,
          hints.videoId,
          hints.creatorHandle
        );
        if (series) {
          return cacheSeriesResolution(initialValidation.url, {
            resolvedCanonicalUrl: workingUrl,
            series,
            fallbackVideoMeta: buildFallbackVideoFromSeries(series, workingUrl, true),
          });
        }
      }

      if (hints.dramaId) {
        const series = await fetchTikTokDramaSeries(
          hints.dramaId,
          hints.videoId,
          hints.creatorHandle
        );
        if (series) {
          const currentPlayable = itemHasPlayableWebVideo(hints.itemStruct);
          if (!currentPlayable && series.kind === 'tiktok_drama') {
            series.webStreamRestricted = true;
          }
          return cacheSeriesResolution(initialValidation.url, {
            resolvedCanonicalUrl: workingUrl,
            series,
            fallbackVideoMeta: buildFallbackVideoFromSeries(
              series,
              workingUrl,
              currentPlayable
            ),
          });
        }
      }

      const fallbackHandle = hints.creatorHandle || handle;
      const fallbackVideoId = hints.videoId || videoId;

      if (
        (hints.statusCode === 203009 ||
          (hints.statusCode !== 0 && !hints.itemStruct)) &&
        fallbackHandle &&
        fallbackVideoId
      ) {
        const matchedDrama = await findDramaForVideoByCreator(
          fallbackHandle,
          fallbackVideoId
        );
        if (matchedDrama) {
          return cacheSeriesResolution(initialValidation.url, {
            resolvedCanonicalUrl: workingUrl,
            series: matchedDrama,
            fallbackVideoMeta: buildFallbackVideoFromSeries(
              matchedDrama,
              workingUrl
            ),
          });
        }
      }

      if (hints.statusCode === 203009) {
        const hasCookies = Boolean(
          process.env.YTDLP_COOKIES_B64?.trim() ||
            process.env.YTDLP_COOKIES_PATH?.trim()
        );
        return cacheSeriesResolution(initialValidation.url, {
          resolvedCanonicalUrl: workingUrl,
          series: null,
          restrictedDramaStatusCode: 203009,
          restrictedDramaError: classifyYtDlpError(
            hints.statusMsg
              ? `status code 203009 (${hints.statusMsg})`
              : 'status code 203009',
            'tiktok',
            hasCookies
          ).userMessage,
        });
      }
    } else if (handle && videoId) {
      const matchedDrama = await findDramaForVideoByCreator(handle, videoId);
      if (matchedDrama) {
        return cacheSeriesResolution(initialValidation.url, {
          resolvedCanonicalUrl: workingUrl,
          series: matchedDrama,
          fallbackVideoMeta: buildFallbackVideoFromSeries(
            matchedDrama,
            workingUrl
          ),
        });
      }
    }
  } catch {
    // Non-fatal: continue with standard single-video resolution via yt-dlp
  }

  return { resolvedCanonicalUrl: workingUrl, series: null };
}
