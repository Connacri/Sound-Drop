import {
  AlertCircle,
  CheckSquare,
  Download,
  ExternalLink,
  Film,
  FolderArchive,
  Headphones,
  Layers,
  ListMusic,
  Loader2,
  MessageSquare,
  Music,
  Play,
  Send,
  Sparkles,
  Square,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { buildApiUrl } from '../lib/apiConfig.ts';
import {
  describeDetectedMediaUrl,
  formatBytes,
  formatDurationMs,
  parseAndValidateMediaUrl,
  type SupportedPlatform,
} from '../lib/soundcloudUrl.ts';
import type {
  BotStatus,
  PlaylistTrackItem,
  ResolvedPlaylist,
  ResolvedTrack,
  ResolvedVideo,
} from '../types/bot.ts';
import { ArtworkThumb } from './ArtworkThumb.tsx';

interface ExtractorWorkspaceProps {
  urlInput: string;
  onUrlInputChange: (value: string) => void;
  resolvedTrack: ResolvedTrack | null;
  resolvedPlaylist: ResolvedPlaylist | null;
  resolvedVideo: ResolvedVideo | null;
  onTrackResolved: (track: ResolvedTrack | null) => void;
  botStatus: BotStatus;
  apiBaseUrl: string;
  onDownloadTriggered: () => void;
  onOpenInSimulator: (url: string) => void;
  isResolving: boolean;
  onResolveUrl: (url: string) => Promise<void>;
  errorMessage: string | null;
  onClearError: () => void;
}

const SOUNDCLOUD_EXAMPLE_URL = 'https://soundcloud.com/forss/flickermood';
const SPOTIFY_EXAMPLE_URL =
  'https://open.spotify.com/track/2aJDlirz6v2a4HREki98cP';
const SC_PLAYLIST_EXAMPLE_URL = 'https://soundcloud.com/forss/sets/soulhack';
const SP_PLAYLIST_EXAMPLE_URL =
  'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M';
const TIKTOK_EXAMPLE_URL =
  'https://www.tiktok.com/@tiktok/video/7106594312292453675';
const TIKTOK_SERIES_EXAMPLE_URL =
  'https://www.tiktok.com/@gordonramsayofficial/video/6965506622420471045';
const FACEBOOK_EXAMPLE_URL =
  'https://www.facebook.com/watch/?v=10153231379946729';

const PLAYLIST_BATCH_SIZE = 20;

function getPlatformDisplayName(
  platform: SupportedPlatform,
  customLabel?: string,
  permalinkUrl?: string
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
    case 'spotify':
      return 'Spotify';
    case 'soundcloud':
      return 'SoundCloud';
    case 'generic':
      if (customLabel?.trim()) return customLabel.trim();
      if (permalinkUrl) {
        try {
          return new URL(permalinkUrl).hostname.replace(/^www\./i, '');
        } catch {
          return 'Site web';
        }
      }
      return 'Site web';
  }
}

export function ExtractorWorkspace({
  urlInput,
  onUrlInputChange,
  resolvedTrack,
  resolvedPlaylist,
  resolvedVideo,
  botStatus,
  apiBaseUrl,
  onDownloadTriggered,
  onOpenInSimulator,
  isResolving,
  onResolveUrl,
  errorMessage,
  onClearError,
}: ExtractorWorkspaceProps) {
  const [localError, setLocalError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [activePlaylistAudio, setActivePlaylistAudio] =
    useState<PlaylistTrackItem | null>(null);
  const [playlistBatchIndex, setPlaylistBatchIndex] = useState(0);
  const [videoFormat, setVideoFormat] = useState<'mp4' | 'mp3'>('mp4');
  const [seriesBatchIndex, setSeriesBatchIndex] = useState(0);
  const [selectedSeriesIndices, setSelectedSeriesIndices] = useState<number[]>([]);
  const [isDownloadingSeriesZip, setIsDownloadingSeriesZip] = useState(false);
  const [seriesZipError, setSeriesZipError] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPlaylistBatchIndex(0);
    setActivePlaylistAudio(null);
  }, [resolvedPlaylist?.id, resolvedPlaylist?.permalinkUrl]);

  useEffect(() => {
    setVideoFormat('mp4');
    setSeriesBatchIndex(0);
    setSeriesZipError(null);
    if (resolvedVideo?.series) {
      const currentIdx = resolvedVideo.series.currentEpisodeIndex;
      setSelectedSeriesIndices(currentIdx ? [currentIdx] : []);
    } else {
      setSelectedSeriesIndices([]);
    }
  }, [resolvedVideo?.id, resolvedVideo?.permalinkUrl, resolvedVideo?.series?.id]);

  const activeError = localError || errorMessage;
  const detectedHint = describeDetectedMediaUrl(urlInput);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    onClearError();
    setActivePlaylistAudio(null);

    const validation = parseAndValidateMediaUrl(urlInput);
    if (!validation.valid) {
      setLocalError(validation.error);
      return;
    }

    await onResolveUrl(validation.url);
  };

  const handleUseExample = async (exampleUrl: string = SOUNDCLOUD_EXAMPLE_URL) => {
    setLocalError(null);
    onClearError();
    setActivePlaylistAudio(null);
    onUrlInputChange(exampleUrl);
    await onResolveUrl(exampleUrl);
  };

  const handleDownloadClick = () => {
    setIsDownloading(true);
    window.setTimeout(() => {
      setIsDownloading(false);
      onDownloadTriggered();
    }, 2500);
  };

  const downloadHref = resolvedTrack
    ? buildApiUrl(
        `/api/soundcloud/download?url=${encodeURIComponent(resolvedTrack.permalinkUrl)}`,
        apiBaseUrl
      )
    : '#';

  const streamHref = resolvedTrack
    ? buildApiUrl(
        `/api/soundcloud/download?url=${encodeURIComponent(resolvedTrack.permalinkUrl)}&inline=1`,
        apiBaseUrl
      )
    : undefined;

  const videoDownloadHref = resolvedVideo
    ? buildApiUrl(
        `/api/video/download?url=${encodeURIComponent(resolvedVideo.permalinkUrl)}`,
        apiBaseUrl
      )
    : '#';

  const videoAudioHref = resolvedVideo
    ? buildApiUrl(
        `/api/video/download?url=${encodeURIComponent(resolvedVideo.permalinkUrl)}&audio=1`,
        apiBaseUrl
      )
    : '#';

  const videoStreamHref = resolvedVideo
    ? buildApiUrl(
        `/api/video/download?url=${encodeURIComponent(resolvedVideo.permalinkUrl)}&inline=1`,
        apiBaseUrl
      )
    : undefined;

  const videoAudioStreamHref = resolvedVideo
    ? buildApiUrl(
        `/api/video/download?url=${encodeURIComponent(resolvedVideo.permalinkUrl)}&audio=1&inline=1`,
        apiBaseUrl
      )
    : undefined;

  const activeSeries = resolvedVideo?.series;
  const totalSeriesEpisodes = activeSeries?.episodes.length ?? 0;
  const seriesBatchStart = seriesBatchIndex * PLAYLIST_BATCH_SIZE;
  const seriesBatchEnd = Math.min(
    seriesBatchStart + PLAYLIST_BATCH_SIZE,
    totalSeriesEpisodes
  );
  const visibleSeriesEpisodes = activeSeries
    ? activeSeries.episodes.slice(seriesBatchStart, seriesBatchEnd)
    : [];
  const hasNextSeriesBatch = seriesBatchEnd < totalSeriesEpisodes;
  const nextSeriesBatchCount = Math.min(
    PLAYLIST_BATCH_SIZE,
    Math.max(0, totalSeriesEpisodes - seriesBatchEnd)
  );
  const nextSeriesBatchEnd = seriesBatchEnd + nextSeriesBatchCount;
  const seriesTargetUrl =
    activeSeries?.seriesUrl || resolvedVideo?.permalinkUrl || '';

  const fullSeriesZipHref = activeSeries
    ? buildApiUrl(
        `/api/video/series/download?url=${encodeURIComponent(
          seriesTargetUrl
        )}&format=${videoFormat}`,
        apiBaseUrl
      )
    : '#';

  const currentSeriesBatchZipHref = activeSeries
    ? buildApiUrl(
        `/api/video/series/download?url=${encodeURIComponent(
          seriesTargetUrl
        )}&format=${videoFormat}&offset=${seriesBatchStart}&limit=${PLAYLIST_BATCH_SIZE}`,
        apiBaseUrl
      )
    : '#';

  const handleToggleSeriesEpisode = (epIndex: number) => {
    setSelectedSeriesIndices((prev) =>
      prev.includes(epIndex)
        ? prev.filter((idx) => idx !== epIndex)
        : [...prev, epIndex].sort((a, b) => a - b)
    );
  };

  const handleSelectAllSeriesEpisodes = () => {
    if (!activeSeries) return;
    setSelectedSeriesIndices(activeSeries.episodes.map((ep) => ep.index));
  };

  const handleClearSeriesEpisodes = () => {
    setSelectedSeriesIndices([]);
  };

  const handleDownloadSelectedSeriesZip = async () => {
    if (!activeSeries || selectedSeriesIndices.length === 0 || isDownloadingSeriesZip) {
      return;
    }
    setSeriesZipError(null);
    setIsDownloadingSeriesZip(true);

    try {
      const res = await fetch(
        buildApiUrl('/api/video/series/download', apiBaseUrl),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: seriesTargetUrl,
            format: videoFormat,
            indices: selectedSeriesIndices,
          }),
        }
      );

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          errBody.error ||
            'Impossible de créer le ZIP pour les épisodes sélectionnés.'
        );
      }

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const utfMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      const asciiMatch = disposition.match(/filename="([^"]+)"/i);
      const filename = utfMatch?.[1]
        ? decodeURIComponent(utfMatch[1])
        : asciiMatch?.[1] || `${activeSeries.title}_${videoFormat.toUpperCase()}.zip`;

      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
      onDownloadTriggered();
    } catch (err) {
      setSeriesZipError(
        err instanceof Error
          ? err.message
          : 'Erreur lors du téléchargement des épisodes sélectionnés.'
      );
    } finally {
      setIsDownloadingSeriesZip(false);
    }
  };

  const previewTrack: ResolvedTrack = resolvedTrack ?? {
    id: 293,
    title: 'Flickermood',
    artist: 'Forss',
    durationMs: 213886,
    permalinkUrl: SOUNDCLOUD_EXAMPLE_URL,
    artworkUrl: null,
    genre: 'Electronic',
    playbackCount: 976048,
    isPreviewOnly: false,
    formatLabel: 'MP3 (converti 192 kbps)',
    sourcePlatform: 'soundcloud',
  };

  const botDisplayHandle = botStatus.username
    ? `@${botStatus.username}`
    : '@SoundDropBot';

  const downloadablePlaylistTracks = resolvedPlaylist
    ? resolvedPlaylist.tracks.filter((t) => t.downloadable)
    : [];

  const totalPlaylistTracks = resolvedPlaylist?.tracks.length ?? 0;
  const totalDownloadable = downloadablePlaylistTracks.length;
  const currentBatchStart = playlistBatchIndex * PLAYLIST_BATCH_SIZE;
  const currentBatchEnd = Math.min(
    currentBatchStart + PLAYLIST_BATCH_SIZE,
    totalDownloadable
  );
  const hasNextBatch = currentBatchEnd < totalDownloadable;
  const nextBatchCount = Math.min(
    PLAYLIST_BATCH_SIZE,
    Math.max(0, totalDownloadable - currentBatchEnd)
  );
  const nextBatchEnd = currentBatchEnd + nextBatchCount;

  const visibleTracksEnd = resolvedPlaylist
    ? Math.min((playlistBatchIndex + 1) * PLAYLIST_BATCH_SIZE, totalPlaylistTracks)
    : 0;
  const visiblePlaylistTracks = resolvedPlaylist
    ? resolvedPlaylist.tracks.slice(currentBatchStart, visibleTracksEnd)
    : [];

  const currentBatchZipHref = resolvedPlaylist
    ? buildApiUrl(
        `/api/playlist/download?url=${encodeURIComponent(
          resolvedPlaylist.permalinkUrl
        )}&offset=${currentBatchStart}&limit=${PLAYLIST_BATCH_SIZE}`,
        apiBaseUrl
      )
    : '#';

  const fullPlaylistZipHref = resolvedPlaylist
    ? buildApiUrl(
        `/api/playlist/download?url=${encodeURIComponent(
          resolvedPlaylist.permalinkUrl
        )}`,
        apiBaseUrl
      )
    : '#';

  return (
    <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
      <section
        aria-labelledby="extractor-heading"
        className="flex flex-col justify-between rounded-xl border border-[#E6E4DF] bg-white p-6 sm:p-8 lg:col-span-7"
      >
        <div>
          <h1
            id="extractor-heading"
            className="headline-balance font-display text-2xl font-bold tracking-tight text-[#161615] sm:text-3xl"
          >
            Télécharger audio ou vidéo en un lien
          </h1>
          <p className="mt-2 max-w-[64ch] text-sm leading-relaxed text-[#63605A]">
            Un seul champ pour tout coller : morceau ou playlist SoundCloud et
            Spotify en MP3/ZIP, ou vidéo depuis YouTube, Facebook, TikTok,
            Instagram et tout site web public en MP4.
          </p>

          <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <motion.button
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => {
                onUrlInputChange(SOUNDCLOUD_EXAMPLE_URL);
                urlInputRef.current?.focus();
              }}
              className="flex items-center gap-3 rounded-lg border border-[#E6E4DF] bg-[#FAF9F6] p-3 text-left transition-colors hover:border-[#D43E00]/40 hover:bg-white"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#D43E00]/10 text-[#D43E00]">
                <Headphones className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold text-[#161615]">
                  Music Downloader
                </span>
                <span className="block truncate text-[11px] text-[#63605A]">
                  SoundCloud &amp; Spotify MP3
                </span>
              </span>
            </motion.button>

            <motion.button
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => {
                onUrlInputChange(TIKTOK_EXAMPLE_URL);
                urlInputRef.current?.focus();
              }}
              className="flex items-center gap-3 rounded-lg border border-[#E6E4DF] bg-[#FAF9F6] p-3 text-left transition-colors hover:border-[#0284C7]/40 hover:bg-white"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0284C7]/10 text-[#0284C7]">
                <Film className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold text-[#161615]">
                  Video Downloader
                </span>
                <span className="block truncate text-[11px] text-[#63605A]">
                  Choix MP3 ou MP4
                </span>
              </span>
            </motion.button>

            <motion.button
              type="button"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => {
                onUrlInputChange(SC_PLAYLIST_EXAMPLE_URL);
                urlInputRef.current?.focus();
              }}
              className="flex items-center gap-3 rounded-lg border border-[#E6E4DF] bg-[#FAF9F6] p-3 text-left transition-colors hover:border-[#15803D]/40 hover:bg-white"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#15803D]/10 text-[#15803D]">
                <ListMusic className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold text-[#161615]">
                  Playlist Downloader
                </span>
                <span className="block truncate text-[11px] text-[#63605A]">
                  Par lots de 20 &amp; ZIP
                </span>
              </span>
            </motion.button>
          </div>

          <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="sc-url-input"
                className="block text-sm font-medium text-[#161615]"
              >
                Lien unique (audio, playlist ou n’importe quel site vidéo)
              </label>
              <div className="mt-2 flex flex-col gap-3 sm:flex-row">
                <input
                  ref={urlInputRef}
                  id="sc-url-input"
                  name="soundcloudUrl"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  placeholder="https://... (SoundCloud, Spotify, YouTube, TikTok, X, Vimeo, Reddit, tout site vidéo)"
                  value={urlInput}
                  onChange={(e) => {
                    onUrlInputChange(e.target.value);
                    if (localError) setLocalError(null);
                    if (errorMessage) onClearError();
                  }}
                  aria-invalid={Boolean(activeError)}
                  aria-describedby={activeError ? 'sc-url-error' : 'sc-url-hint'}
                  className="min-h-[44px] w-full flex-1 rounded-lg border border-[#D8D5CE] bg-[#FAF9F6] px-3.5 py-2.5 font-mono text-sm text-[#161615] placeholder:text-[#8A867E] focus:border-[#D43E00] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isResolving}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#D43E00] px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#B83600] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                >
                  {isResolving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Analyse...</span>
                    </>
                  ) : (
                    <span>
                      {detectedHint?.kind === 'video'
                        ? 'Extraire la vidéo'
                        : detectedHint?.kind === 'playlist'
                          ? 'Charger la playlist'
                          : 'Extraire l’audio'}
                    </span>
                  )}
                </button>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p
                  id="sc-url-hint"
                  data-testid="detected-media-hint"
                  className={`text-xs ${
                    detectedHint
                      ? detectedHint.kind === 'video'
                        ? 'font-medium text-[#1D4ED8]'
                        : detectedHint.platform === 'spotify'
                          ? 'font-medium text-[#15803D]'
                          : 'font-medium text-[#D43E00]'
                      : 'text-[#63605A]'
                  }`}
                >
                  {detectedHint
                    ? `Détection auto : ${detectedHint.label}`
                    : 'Champ unique : détection auto audio, playlist ou vidéo sur tous les domaines web publics'}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <button
                    type="button"
                    onClick={() => void handleUseExample(SOUNDCLOUD_EXAMPLE_URL)}
                    className="text-xs font-medium text-[#D43E00] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                  >
                    Titre SoundCloud
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUseExample(SC_PLAYLIST_EXAMPLE_URL)}
                    className="text-xs font-medium text-[#D43E00] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                  >
                    Playlist SoundCloud
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUseExample(SPOTIFY_EXAMPLE_URL)}
                    className="text-xs font-medium text-[#15803D] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
                  >
                    Titre Spotify
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUseExample(SP_PLAYLIST_EXAMPLE_URL)}
                    className="text-xs font-medium text-[#15803D] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D]"
                  >
                    Playlist Spotify
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUseExample(TIKTOK_EXAMPLE_URL)}
                    className="text-xs font-medium text-[#1D4ED8] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
                  >
                    Vidéo TikTok
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUseExample(TIKTOK_SERIES_EXAMPLE_URL)}
                    className="text-xs font-medium text-[#1D4ED8] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
                  >
                    Série TikTok
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUseExample(FACEBOOK_EXAMPLE_URL)}
                    className="text-xs font-medium text-[#1D4ED8] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
                  >
                    Vidéo Facebook
                  </button>
                </div>
              </div>
            </div>

            {activeError && (
              <div
                id="sc-url-error"
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B]"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#B91C1C]"
                  aria-hidden="true"
                />
                <span>{activeError}</span>
              </div>
            )}
          </form>
        </div>

        <div className="mt-8 border-t border-[#E6E4DF] pt-6">
          {isResolving ? (
            <div
              aria-label="Chargement des métadonnées"
              className="flex animate-pulse items-center gap-4"
            >
              <div className="h-24 w-24 shrink-0 rounded-lg bg-[#ECEAE4]" />
              <div className="flex-1 space-y-2.5">
                <div className="h-5 w-2/3 rounded bg-[#ECEAE4]" />
                <div className="h-4 w-1/2 rounded bg-[#ECEAE4]" />
                <div className="h-9 w-40 rounded bg-[#ECEAE4]" />
              </div>
            </div>
          ) : resolvedVideo ? (
            <div className="space-y-5" data-testid="resolved-video-card">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <ArtworkThumb
                  src={resolvedVideo.thumbnailUrl}
                  alt={`Miniature de ${resolvedVideo.title}`}
                  sizeClass="h-24 w-24"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="truncate font-display text-lg font-bold text-[#161615]">
                      {resolvedVideo.title}
                    </h2>
                    <a
                      href={resolvedVideo.permalinkUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#63605A] hover:text-[#161615] whitespace-nowrap shrink-0"
                    >
                      <span>
                        Ouvrir sur{' '}
                        {getPlatformDisplayName(
                          resolvedVideo.platform,
                          resolvedVideo.platformLabel,
                          resolvedVideo.permalinkUrl
                        )}
                      </span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>

                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#63605A]">
                    <span className="font-medium text-[#161615]">
                      {resolvedVideo.uploader}
                    </span>
                    {resolvedVideo.durationMs > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDurationMs(resolvedVideo.durationMs)}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      {getPlatformDisplayName(
                        resolvedVideo.platform,
                        resolvedVideo.platformLabel,
                        resolvedVideo.permalinkUrl
                      )}
                    </span>
                    {resolvedVideo.resolutionLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {resolvedVideo.resolutionLabel}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{resolvedVideo.formatLabel}</span>
                    {resolvedVideo.filesizeApproxBytes && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          ~{formatBytes(resolvedVideo.filesizeApproxBytes)}
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              {resolvedVideo.streamUnavailableReason ? (
                <div className="space-y-4">
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] p-3.5 text-xs leading-relaxed text-[#92400E]"
                  >
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <p className="font-semibold">
                        Flux vidéo restreint sur TikTok Web
                      </p>
                      <p>{resolvedVideo.streamUnavailableReason}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={resolvedVideo.permalinkUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#161615] px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#2E2E2B]"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      <span>Ouvrir l’épisode sur TikTok</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => onOpenInSimulator(resolvedVideo.permalinkUrl)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#D8D5CE] bg-white px-4 py-2.5 text-sm font-medium text-[#161615] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                    >
                      <MessageSquare className="h-4 w-4" aria-hidden="true" />
                      <span>Simuler dans Telegram</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#63605A]">
                        Choisissez le format de téléchargement :
                      </span>
                      <div
                        role="group"
                        aria-label="Format de sortie vidéo"
                        className="inline-flex rounded-lg border border-[#D8D5CE] bg-[#F2F0EC] p-1"
                      >
                        <button
                          type="button"
                          onClick={() => setVideoFormat('mp4')}
                          aria-pressed={videoFormat === 'mp4'}
                          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                            videoFormat === 'mp4'
                              ? 'bg-white text-[#161615] shadow-xs'
                              : 'text-[#63605A] hover:text-[#161615]'
                          }`}
                        >
                          <Film className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Vidéo (MP4)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setVideoFormat('mp3')}
                          aria-pressed={videoFormat === 'mp3'}
                          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                            videoFormat === 'mp3'
                              ? 'bg-white text-[#D43E00] shadow-xs'
                              : 'text-[#63605A] hover:text-[#161615]'
                          }`}
                        >
                          <Music className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Audio (MP3)</span>
                        </button>
                      </div>
                    </div>

                    {videoFormat === 'mp4' ? (
                      <video
                        controls
                        preload="none"
                        playsInline
                        poster={resolvedVideo.thumbnailUrl ?? undefined}
                        src={videoStreamHref}
                        className="max-h-[340px] w-full rounded-lg bg-[#161615]"
                        aria-label={`Lire la vidéo ${resolvedVideo.title}`}
                      />
                    ) : (
                      <div className="rounded-lg border border-[#E6E4DF] bg-[#FAF9F6] p-3">
                        <p className="mb-2 text-xs font-medium text-[#161615]">
                          Aperçu audio MP3 : {resolvedVideo.title}
                        </p>
                        <audio
                          controls
                          preload="none"
                          src={videoAudioStreamHref}
                          className="h-10 w-full"
                          aria-label={`Écouter l’audio MP3 de ${resolvedVideo.title}`}
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={videoFormat === 'mp4' ? videoDownloadHref : videoAudioHref}
                      download
                      onClick={handleDownloadClick}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#161615] px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#2E2E2B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#161615]"
                    >
                      {isDownloading ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>
                        {videoFormat === 'mp4'
                          ? 'Télécharger en MP4'
                          : 'Télécharger en MP3'}
                      </span>
                    </a>

                    <a
                      href={videoFormat === 'mp4' ? videoAudioHref : videoDownloadHref}
                      download
                      onClick={handleDownloadClick}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#D8D5CE] bg-[#FAF9F6] px-4 py-2.5 text-sm font-medium text-[#161615] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#F2F0EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                    >
                      {videoFormat === 'mp4' ? (
                        <>
                          <Music className="h-4 w-4" aria-hidden="true" />
                          <span>Ou télécharger en MP3</span>
                        </>
                      ) : (
                        <>
                          <Film className="h-4 w-4" aria-hidden="true" />
                          <span>Ou télécharger en MP4</span>
                        </>
                      )}
                    </a>

                    <button
                      type="button"
                      onClick={() => onOpenInSimulator(resolvedVideo.permalinkUrl)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#D8D5CE] bg-white px-4 py-2.5 text-sm font-medium text-[#161615] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                    >
                      <MessageSquare className="h-4 w-4" aria-hidden="true" />
                      <span>Simuler dans Telegram</span>
                    </button>
                  </div>
                </>
              )}

              {activeSeries && activeSeries.episodes.length > 0 && (
                <div
                  data-testid="resolved-series-panel"
                  className="space-y-4 rounded-xl border border-[#D8D5CE] bg-[#FAF9F6] p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#1D4ED8]">
                        <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>
                          Série détectée : {activeSeries.title}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#63605A]">
                        {activeSeries.creator} ·{' '}
                        <span className="font-mono tabular-nums">
                          {totalSeriesEpisodes} épisode
                          {totalSeriesEpisodes > 1 ? 's' : ''}
                        </span>
                        {activeSeries.currentEpisodeIndex
                          ? ` · Épisode collé : #${activeSeries.currentEpisodeIndex}`
                          : ''}
                      </p>
                    </div>
                    <a
                      href={activeSeries.seriesUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#63605A] hover:text-[#161615]"
                    >
                      <span>Voir la série</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>

                  {!activeSeries.webStreamRestricted && (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <a
                        href={fullSeriesZipHref}
                        download
                        onClick={handleDownloadClick}
                        className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#161615] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#2E2E2B]"
                      >
                        <FolderArchive className="h-4 w-4" aria-hidden="true" />
                        <span>
                          Télécharger toute la série ({totalSeriesEpisodes} ·{' '}
                          {videoFormat.toUpperCase()})
                        </span>
                      </a>

                      {totalSeriesEpisodes > PLAYLIST_BATCH_SIZE && (
                        <a
                          href={currentSeriesBatchZipHref}
                          download
                          onClick={handleDownloadClick}
                          className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-[#D8D5CE] bg-white px-4 py-2 text-xs font-semibold text-[#161615] whitespace-nowrap shrink-0 hover:bg-[#F2F0EC]"
                        >
                          <FolderArchive className="h-4 w-4" aria-hidden="true" />
                          <span>
                            Lot {seriesBatchStart + 1}–{seriesBatchEnd} en ZIP (
                            {videoFormat.toUpperCase()})
                          </span>
                        </a>
                      )}

                      <button
                        type="button"
                        disabled={
                          selectedSeriesIndices.length === 0 || isDownloadingSeriesZip
                        }
                        onClick={() => void handleDownloadSelectedSeriesZip()}
                        className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#D43E00] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#B83600] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isDownloadingSeriesZip ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="h-4 w-4" aria-hidden="true" />
                        )}
                        <span>
                          Télécharger la sélection ({selectedSeriesIndices.length} ·{' '}
                          {videoFormat.toUpperCase()})
                        </span>
                      </button>
                    </div>
                  )}

                  {seriesZipError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{seriesZipError}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E6E4DF] pt-3">
                    {!activeSeries.webStreamRestricted ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleSelectAllSeriesEpisodes}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#D8D5CE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#161615] hover:bg-[#F2F0EC]"
                        >
                          <CheckSquare className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                          <span>Tout sélectionner ({totalSeriesEpisodes})</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleClearSeriesEpisodes}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#D8D5CE] bg-white px-2.5 py-1.5 text-xs font-medium text-[#63605A] hover:bg-[#F2F0EC]"
                        >
                          <Square className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Tout désélectionner</span>
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] font-medium text-[#92400E]">
                        Épisodes {seriesBatchStart + 1}–{seriesBatchEnd} sur{' '}
                        {totalSeriesEpisodes}
                      </span>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {seriesBatchIndex > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSeriesBatchIndex((prev) => Math.max(0, prev - 1))
                          }
                          className="rounded-md border border-[#D8D5CE] bg-white px-3 py-1.5 text-xs font-medium text-[#161615] hover:bg-[#F2F0EC]"
                        >
                          ◀️ 20 précédents
                        </button>
                      )}
                      {hasNextSeriesBatch && (
                        <button
                          type="button"
                          onClick={() => setSeriesBatchIndex((prev) => prev + 1)}
                          className="rounded-md bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1]"
                        >
                          ▶️ {nextSeriesBatchCount} suivants ({seriesBatchEnd + 1}–
                          {nextSeriesBatchEnd} / {totalSeriesEpisodes})
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-[340px] divide-y divide-[#E6E4DF] overflow-y-auto rounded-lg border border-[#E6E4DF] bg-white">
                    {visibleSeriesEpisodes.map((ep) => {
                      const isChecked =
                        !activeSeries.webStreamRestricted &&
                        selectedSeriesIndices.includes(ep.index);
                      const epNum = ep.episodeNumber ?? ep.index;
                      return (
                        <div
                          key={`${ep.index}-${ep.id}`}
                          className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs ${
                            isChecked ? 'bg-[#FFF7ED]/70' : 'hover:bg-[#FAF9F6]'
                          }`}
                        >
                          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                            {!activeSeries.webStreamRestricted && (
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => handleToggleSeriesEpisode(ep.index)}
                                className="h-4 w-4 rounded border-[#D8D5CE] accent-[#D43E00]"
                              />
                            )}
                            <span className="w-8 shrink-0 font-mono tabular-nums text-[#8A867E]">
                              #{String(epNum).padStart(2, '0')}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-[#161615]">
                                {ep.title}
                              </p>
                              <p className="truncate text-[11px] text-[#63605A]">
                                {ep.durationMs > 0
                                  ? formatDurationMs(ep.durationMs)
                                  : 'TikTok'}
                                {ep.isCurrentEpisode ? ' · Épisode actuel' : ''}
                                {ep.isPreviewOnly ? ' · Aperçu limité' : ''}
                              </p>
                            </div>
                          </label>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {activeSeries.webStreamRestricted ? (
                              <a
                                href={ep.permalinkUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex min-h-[30px] items-center gap-1 rounded-md bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#63605A] hover:bg-[#F2F0EC] hover:text-[#161615]"
                              >
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                <span>Ouvrir</span>
                              </a>
                            ) : (
                              <>
                                <a
                                  href={buildApiUrl(
                                    `/api/video/download?url=${encodeURIComponent(
                                      ep.permalinkUrl
                                    )}`,
                                    apiBaseUrl
                                  )}
                                  download
                                  onClick={handleDownloadClick}
                                  className="inline-flex min-h-[30px] items-center gap-1 rounded-md bg-[#EDF1F5] px-2.5 py-1 text-[11px] font-semibold text-[#0284C7] hover:bg-[#E0EBF5]"
                                >
                                  MP4
                                </a>
                                <a
                                  href={buildApiUrl(
                                    `/api/video/download?url=${encodeURIComponent(
                                      ep.permalinkUrl
                                    )}&audio=1`,
                                    apiBaseUrl
                                  )}
                                  download
                                  onClick={handleDownloadClick}
                                  className="inline-flex min-h-[30px] items-center gap-1 rounded-md bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-semibold text-[#D43E00] hover:bg-[#F2F0EC]"
                                >
                                  MP3
                                </a>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : resolvedPlaylist ? (
            <div className="space-y-5" data-testid="resolved-playlist-card">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <ArtworkThumb
                  src={resolvedPlaylist.artworkUrl}
                  alt={`Pochette de ${resolvedPlaylist.title}`}
                  sizeClass="h-24 w-24"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="truncate font-display text-lg font-bold text-[#161615]">
                      {resolvedPlaylist.title}
                    </h2>
                    <a
                      href={resolvedPlaylist.permalinkUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#63605A] hover:text-[#161615] whitespace-nowrap shrink-0"
                    >
                      <span>
                        {resolvedPlaylist.sourcePlatform === 'spotify'
                          ? 'Ouvrir sur Spotify'
                          : 'Ouvrir sur SoundCloud'}
                      </span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>

                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#63605A]">
                    <span className="font-medium text-[#161615]">
                      {resolvedPlaylist.artist}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {resolvedPlaylist.tracks.length} morceau
                      {resolvedPlaylist.tracks.length > 1 ? 'x' : ''}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {resolvedPlaylist.sourcePlatform === 'spotify'
                        ? resolvedPlaylist.resourceType === 'album'
                          ? 'Album Spotify (audio via SoundCloud)'
                          : 'Playlist Spotify (audio via SoundCloud)'
                        : 'Playlist SoundCloud'}
                    </span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {totalDownloadable > 0 && (
                  <a
                    href={currentBatchZipHref}
                    download
                    onClick={handleDownloadClick}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#161615] px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#2E2E2B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#161615]"
                  >
                    {isDownloading ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <FolderArchive className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>
                      {totalDownloadable > PLAYLIST_BATCH_SIZE
                        ? `Télécharger ce lot (${currentBatchStart + 1}–${currentBatchEnd} / ${totalDownloadable})`
                        : `Télécharger la playlist (.zip · ${totalDownloadable} MP3)`}
                    </span>
                  </a>
                )}

                {hasNextBatch && (
                  <button
                    type="button"
                    onClick={() => setPlaylistBatchIndex((prev) => prev + 1)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#D43E00] px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#B83600] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                  >
                    <span>
                      20 suivants ({currentBatchEnd + 1}–{nextBatchEnd} /{' '}
                      {totalDownloadable})
                    </span>
                  </button>
                )}

                {playlistBatchIndex > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setPlaylistBatchIndex((prev) => Math.max(0, prev - 1))
                    }
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#D8D5CE] bg-[#FAF9F6] px-4 py-2.5 text-sm font-medium text-[#161615] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#F2F0EC]"
                  >
                    <span>20 précédents</span>
                  </button>
                )}

                {totalDownloadable > PLAYLIST_BATCH_SIZE && (
                  <a
                    href={fullPlaylistZipHref}
                    download
                    onClick={handleDownloadClick}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#D8D5CE] bg-white px-4 py-2.5 text-sm font-medium text-[#161615] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                  >
                    <FolderArchive className="h-4 w-4" aria-hidden="true" />
                    <span>Tout en ZIP ({totalDownloadable} MP3)</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onOpenInSimulator(resolvedPlaylist.permalinkUrl)
                  }
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#D8D5CE] bg-white px-4 py-2.5 text-sm font-medium text-[#161615] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                >
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  <span>Simuler dans Telegram</span>
                </button>
              </div>

              {activePlaylistAudio && (
                <div className="rounded-lg border border-[#E6E4DF] bg-[#FAF9F6] p-3">
                  <p className="mb-2 truncate text-xs font-medium text-[#161615]">
                    Lecture : {activePlaylistAudio.artist} —{' '}
                    {activePlaylistAudio.title}
                  </p>
                  <audio
                    controls
                    autoPlay
                    src={buildApiUrl(
                      `/api/soundcloud/download?url=${encodeURIComponent(
                        activePlaylistAudio.permalinkUrl
                      )}&inline=1`,
                      apiBaseUrl
                    )}
                    className="h-9 w-full"
                    aria-label={`Écouter ${activePlaylistAudio.title}`}
                  />
                </div>
              )}

              <div className="max-h-[360px] divide-y divide-[#F0EEE9] overflow-y-auto rounded-lg border border-[#E6E4DF]">
                {visiblePlaylistTracks.map((item) => (
                  <div
                    key={`${item.index}-${item.id}`}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm hover:bg-[#FAF9F6]"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="w-7 shrink-0 font-mono text-xs tabular-nums text-[#8A867E]">
                        {String(item.index).padStart(2, '0')}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-[#161615]">
                          {item.title}
                        </p>
                        <p className="truncate text-xs text-[#63605A]">
                          {item.artist}
                          {item.durationMs > 0 && (
                            <>
                              {' '}
                              ·{' '}
                              <span className="font-mono tabular-nums">
                                {formatDurationMs(item.durationMs)}
                              </span>
                            </>
                          )}
                          {item.statusNote && (
                            <span className="text-[#B45309]">
                              {' '}
                              · {item.statusNote}
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    {item.downloadable ? (
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setActivePlaylistAudio(item)}
                          aria-label={`Écouter ${item.title}`}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[#D8D5CE] bg-white px-2.5 py-1 text-xs font-medium text-[#161615] hover:bg-[#F2F0EC]"
                        >
                          <Play className="h-3 w-3" aria-hidden="true" />
                          <span>Écouter</span>
                        </button>
                        <a
                          href={buildApiUrl(
                            `/api/soundcloud/download?url=${encodeURIComponent(
                              item.permalinkUrl
                            )}`,
                            apiBaseUrl
                          )}
                          download
                          onClick={handleDownloadClick}
                          aria-label={`Télécharger ${item.title} en MP3`}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-md bg-[#FAF9F6] px-2.5 py-1 text-xs font-semibold text-[#D43E00] hover:bg-[#F2F0EC]"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>MP3</span>
                        </a>
                      </div>
                    ) : (
                      <span className="shrink-0 text-xs text-[#8A867E]">
                        Indisponible
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : resolvedTrack ? (
            <div className="space-y-5" data-testid="resolved-track-card">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <ArtworkThumb
                  src={resolvedTrack.artworkUrl}
                  alt={`Pochette de ${resolvedTrack.title} par ${resolvedTrack.artist}`}
                  sizeClass="h-24 w-24"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="truncate font-display text-lg font-bold text-[#161615]">
                      {resolvedTrack.title}
                    </h2>
                    <a
                      href={resolvedTrack.permalinkUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#63605A] hover:text-[#161615] whitespace-nowrap shrink-0"
                    >
                      <span>
                        {resolvedTrack.sourcePlatform === 'spotify'
                          ? 'Ouvrir sur Spotify'
                          : 'Ouvrir sur SoundCloud'}
                      </span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>

                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#63605A]">
                    <span className="font-medium text-[#161615]">
                      {resolvedTrack.artist}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatDurationMs(resolvedTrack.durationMs)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {resolvedTrack.sourcePlatform === 'spotify'
                        ? 'Spotify (audio via SoundCloud)'
                        : 'SoundCloud'}
                    </span>
                    {resolvedTrack.genre && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{resolvedTrack.genre}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{resolvedTrack.formatLabel}</span>
                  </p>

                  {resolvedTrack.isPreviewOnly && (
                    <p className="mt-2 text-xs font-medium text-[#B45309]">
                      Attention : ce titre est marqué SoundCloud Go+, seul un
                      extrait de 30 secondes est disponible publiquement.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <audio
                  controls
                  preload="none"
                  src={streamHref}
                  className="h-10 w-full"
                  aria-label={`Écouter ${resolvedTrack.title}`}
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={downloadHref}
                  download
                  onClick={handleDownloadClick}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#161615] px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#2E2E2B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#161615]"
                >
                  {isDownloading ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Télécharger le MP3</span>
                </a>

                <button
                  type="button"
                  onClick={() => onOpenInSimulator(resolvedTrack.permalinkUrl)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#D8D5CE] bg-white px-4 py-2.5 text-sm font-medium text-[#161615] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                >
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  <span>Simuler dans Telegram</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-[#161615]">
                  Aucun média analysé pour le moment
                </p>
                <p className="mt-0.5 text-xs text-[#63605A]">
                  Collez n’importe quelle URL publique contenant de l’audio ou de
                  la vidéo ci-dessus, ou chargez un exemple.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleUseExample(SOUNDCLOUD_EXAMPLE_URL)}
                className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-[#D8D5CE] bg-[#FAF9F6] px-4 py-2 text-xs font-semibold text-[#161615] whitespace-nowrap shrink-0 hover:bg-[#F2F0EC]"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Essayer maintenant</span>
              </button>
            </div>
          )}
        </div>
      </section>

      <aside
        aria-label="Aperçu du rendu dans Telegram"
        className="flex flex-col justify-between rounded-xl border border-[#E6E4DF] bg-white p-6 lg:col-span-5"
      >
        <div>
          <div className="flex items-center justify-between gap-2 border-b border-[#E6E4DF] pb-4">
            <div>
              <h2 className="font-display text-base font-bold text-[#161615]">
                Aperçu Telegram
              </h2>
              <p className="text-xs text-[#63605A]">
                {resolvedVideo
                  ? 'Envoi vidéo MP4 généré pour ce lien'
                  : resolvedPlaylist
                    ? 'Envoi séquentiel généré pour cette playlist'
                    : resolvedTrack
                      ? 'Message généré pour ce morceau'
                      : 'Aperçu type d’une réponse du bot'}
              </p>
            </div>
            <span className="font-mono text-xs text-[#63605A]">
              {botDisplayHandle}
            </span>
          </div>

          {resolvedVideo ? (
            <div className="mt-4 space-y-3 rounded-lg bg-[#EDF1F5] p-4">
              <div className="ml-auto max-w-[88%] rounded-xl rounded-br-sm bg-[#DDF4C8] px-3.5 py-2.5 text-xs text-[#161615]">
                <p className="break-all font-mono text-[11px] leading-relaxed text-[#14532D]">
                  {resolvedVideo.permalinkUrl}
                </p>
                <p className="mt-1 text-right font-mono text-[10px] tabular-nums text-[#4D7C0F]">
                  11:52
                </p>
              </div>

              <div className="mr-auto max-w-[92%] rounded-xl rounded-bl-sm bg-white p-3 text-xs text-[#161615]">
                <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-[#161615]">
                  {resolvedVideo.thumbnailUrl ? (
                    <img
                      src={resolvedVideo.thumbnailUrl}
                      alt={resolvedVideo.title}
                      className="h-full w-full object-cover opacity-85"
                    />
                  ) : null}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-[#161615]">
                      <Film className="h-4 w-4" aria-hidden="true" />
                    </div>
                  </div>
                  <span className="absolute right-2 bottom-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-white">
                    {resolvedVideo.durationMs > 0
                      ? formatDurationMs(resolvedVideo.durationMs)
                      : 'MP4'}
                  </span>
                </div>

                <div className="mt-2.5 space-y-0.5 text-[11px] leading-relaxed text-[#3F3E3A]">
                  <p className="font-semibold text-[#161615]">
                    {resolvedVideo.uploader} — {resolvedVideo.title}
                  </p>
                  <p className="text-[#63605A]">
                    Plateforme :{' '}
                    {getPlatformDisplayName(
                      resolvedVideo.platform,
                      resolvedVideo.platformLabel,
                      resolvedVideo.permalinkUrl
                    )}{' '}
                    · {resolvedVideo.resolutionLabel}
                  </p>
                  <p className="pt-1 font-medium text-[#161615]">
                    {resolvedVideo.series
                      ? `📚 Série détectée (${resolvedVideo.series.totalEpisodes} épisodes) :`
                      : 'Choisissez le format de téléchargement :'}
                  </p>
                  {resolvedVideo.series ? (
                    <div className="space-y-1.5 pt-1.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        <span className="inline-flex items-center justify-center rounded-lg bg-[#0284C7]/10 px-2 py-1.5 text-[10px] font-semibold text-[#0284C7]">
                          🎬 Cet épisode (MP4)
                        </span>
                        <span className="inline-flex items-center justify-center rounded-lg bg-[#0284C7]/10 px-2 py-1.5 text-[10px] font-semibold text-[#0284C7]">
                          🎵 Cet épisode (MP3)
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <span className="inline-flex items-center justify-center rounded-lg bg-[#0284C7]/10 px-2 py-1.5 text-[10px] font-semibold text-[#0284C7]">
                          📦 Toute la série ({resolvedVideo.series.totalEpisodes} · MP4)
                        </span>
                        <span className="inline-flex items-center justify-center rounded-lg bg-[#0284C7]/10 px-2 py-1.5 text-[10px] font-semibold text-[#0284C7]">
                          🎵 Toute la série ({resolvedVideo.series.totalEpisodes} · MP3)
                        </span>
                      </div>
                      <span className="inline-flex w-full items-center justify-center rounded-lg bg-[#0284C7]/10 px-2 py-1.5 text-[10px] font-semibold text-[#0284C7]">
                        ☑️ Choisir des épisodes ({resolvedVideo.series.totalEpisodes})
                      </span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 pt-1.5">
                      <span className="inline-flex items-center justify-center rounded-lg bg-[#0284C7]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#0284C7]">
                        🎬 MP4 (Vidéo)
                      </span>
                      <span className="inline-flex items-center justify-center rounded-lg bg-[#0284C7]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#0284C7]">
                        🎵 MP3 (Audio)
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : resolvedPlaylist ? (
            <div className="mt-4 space-y-3 rounded-lg bg-[#EDF1F5] p-4">
              <div className="ml-auto max-w-[88%] rounded-xl rounded-br-sm bg-[#DDF4C8] px-3.5 py-2.5 text-xs text-[#161615]">
                <p className="break-all font-mono text-[11px] leading-relaxed text-[#14532D]">
                  {resolvedPlaylist.permalinkUrl}
                </p>
                <p className="mt-1 text-right font-mono text-[10px] tabular-nums text-[#4D7C0F]">
                  11:52
                </p>
              </div>

              <div className="mr-auto max-w-[92%] rounded-xl rounded-bl-sm bg-white p-3.5 text-xs text-[#161615]">
                <p className="font-semibold text-[#161615]">
                  Playlist « {resolvedPlaylist.title} » (
                  {downloadablePlaylistTracks.length} morceaux)
                </p>
                <p className="mt-0.5 text-[11px] text-[#63605A]">
                  Envoi automatique des MP3 dans le chat :
                </p>

                  <div className="mt-2.5 space-y-2 border-t border-[#F0EEE9] pt-2.5">
                    {downloadablePlaylistTracks
                      .slice(currentBatchStart, currentBatchStart + 3)
                      .map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center gap-2.5 text-[11px]"
                        >
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0284C7] text-white">
                            <Play className="ml-0.5 h-3 w-3" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-[#161615]">
                              {item.index}. {item.title}
                            </p>
                            <p className="truncate text-[#63605A]">
                              {item.artist} · MP3
                            </p>
                          </div>
                        </div>
                      ))}
                    {hasNextBatch && (
                      <div className="pt-1">
                        <span className="inline-flex w-full items-center justify-center rounded-lg bg-[#0284C7]/10 px-3 py-1.5 text-center text-[11px] font-semibold text-[#0284C7]">
                          ▶️ Envoyer les {nextBatchCount} suivants (
                          {currentBatchEnd + 1}–{nextBatchEnd} / {totalDownloadable})
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
          ) : (
            <div className="mt-4 space-y-3 rounded-lg bg-[#EDF1F5] p-4">
              <div className="ml-auto max-w-[88%] rounded-xl rounded-br-sm bg-[#DDF4C8] px-3.5 py-2.5 text-xs text-[#161615]">
                <p className="break-all font-mono text-[11px] leading-relaxed text-[#14532D]">
                  {previewTrack.permalinkUrl}
                </p>
                <p className="mt-1 text-right font-mono text-[10px] tabular-nums text-[#4D7C0F]">
                  11:52
                </p>
              </div>

              <div className="mr-auto max-w-[92%] rounded-xl rounded-bl-sm bg-white p-3.5 text-xs text-[#161615]">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0284C7] text-white">
                    <Play className="ml-0.5 h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-[#161615]">
                      {previewTrack.title}
                    </p>
                    <p className="truncate text-[11px] text-[#63605A]">
                      {previewTrack.artist} ·{' '}
                      <span className="font-mono tabular-nums">
                        {formatDurationMs(previewTrack.durationMs)}
                      </span>{' '}
                      · MP3
                    </p>
                  </div>
                </div>

                <div className="mt-3 border-t border-[#F0EEE9] pt-2.5 text-[11px] leading-relaxed text-[#3F3E3A]">
                  <p>
                    {previewTrack.artist} — {previewTrack.title}
                  </p>
                  <p className="font-mono tabular-nums text-[#63605A]">
                    Durée : {formatDurationMs(previewTrack.durationMs)}
                  </p>
                  {previewTrack.sourcePlatform === 'spotify' && (
                    <p className="text-[#63605A]">
                      Source : Spotify (audio via SoundCloud)
                    </p>
                  )}
                  <div className="mt-2.5 space-y-1.5 border-t border-[#F0EEE9] pt-2.5">
                    <span className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0284C7]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#0284C7]">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      <span>✨ OPEN MEDIA CENTER</span>
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <span className="inline-flex items-center justify-center rounded-lg bg-[#F2F0EC] px-2 py-1 text-[10px] font-semibold text-[#161615]">
                        🎧 Music
                      </span>
                      <span className="inline-flex items-center justify-center rounded-lg bg-[#F2F0EC] px-2 py-1 text-[10px] font-semibold text-[#161615]">
                        🎬 Video
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-between gap-3 border-t border-[#E6E4DF] pt-4 text-xs text-[#63605A]">
          <span>
            {resolvedVideo
              ? 'Choix MP3 / MP4 sur Telegram'
              : 'Extraction MP3 automatique sur Telegram'}
          </span>
          <button
            type="button"
            onClick={() =>
              onOpenInSimulator(
                resolvedVideo?.permalinkUrl ||
                  resolvedPlaylist?.permalinkUrl ||
                  previewTrack.permalinkUrl
              )
            }
            className="inline-flex items-center gap-1.5 font-semibold text-[#D43E00] whitespace-nowrap shrink-0 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ouvrir le simulateur</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
