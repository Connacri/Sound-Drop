export type ActiveTab = 'extractor' | 'simulator' | 'config';

export interface BotStatus {
  configured: boolean;
  running: boolean;
  mode: 'webhook' | 'polling';
  webhookUrl: string | null;
  username: string | null;
  firstName: string | null;
  startedAt: string | null;
  lastError: string | null;
  processedCount: number;
  forceSubscribe?: {
    enabled: boolean;
    groupConfigured: boolean;
    channelConfigured: boolean;
  };
}

export interface ResolvedTrack {
  id: number;
  title: string;
  artist: string;
  durationMs: number;
  permalinkUrl: string;
  artworkUrl: string | null;
  genre: string | null;
  playbackCount: number;
  isPreviewOnly: boolean;
  formatLabel: string;
  sourcePlatform?: 'soundcloud' | 'spotify';
}

export interface VideoSeriesEpisode {
  index: number;
  id: string;
  title: string;
  durationMs: number;
  permalinkUrl: string;
  thumbnailUrl: string | null;
  episodeNumber: number | null;
  isCurrentEpisode: boolean;
  isPreviewOnly?: boolean;
}

export interface VideoSeriesInfo {
  id: string;
  title: string;
  creator: string;
  creatorHandle: string | null;
  seriesUrl: string;
  coverUrl: string | null;
  kind: 'tiktok_playlist' | 'tiktok_drama';
  totalEpisodes: number;
  currentEpisodeIndex: number | null;
  episodes: VideoSeriesEpisode[];
  webStreamRestricted?: boolean;
}

export interface ResolvedVideo {
  id: string;
  title: string;
  uploader: string;
  durationMs: number;
  permalinkUrl: string;
  thumbnailUrl: string | null;
  platform: 'youtube' | 'facebook' | 'tiktok' | 'instagram' | 'generic';
  platformLabel?: string;
  resolutionLabel: string;
  formatLabel: string;
  filesizeApproxBytes: number | null;
  series?: VideoSeriesInfo;
  streamUnavailableReason?: string;
}

export interface PlaylistTrackItem {
  index: number;
  id: string;
  title: string;
  artist: string;
  durationMs: number;
  permalinkUrl: string;
  artworkUrl: string | null;
  sourcePlatform: 'soundcloud' | 'spotify';
  downloadable: boolean;
  statusNote: string | null;
}

export interface ResolvedPlaylist {
  id: string;
  title: string;
  artist: string;
  permalinkUrl: string;
  artworkUrl: string | null;
  trackCount: number;
  sourcePlatform: 'soundcloud' | 'spotify';
  resourceType: 'playlist' | 'album';
  tracks: PlaylistTrackItem[];
  truncated: boolean;
}

export type ExtractionSource = 'web' | 'telegram' | 'simulateur';
export type ExtractionStatus = 'success' | 'error';

export interface ExtractionRecord {
  id: string;
  createdAt: string;
  source: ExtractionSource;
  status: ExtractionStatus;
  url: string;
  title: string;
  artist: string;
  durationMs: number;
  sizeBytes: number | null;
  artworkUrl: string | null;
  errorMessage: string | null;
}

export interface SimulatorChatItem {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  timestamp: string;
  kind?: 'text' | 'audio' | 'playlist' | 'video' | 'error';
  track?: ResolvedTrack;
  playlist?: ResolvedPlaylist;
  playlistBatch?: {
    offset: number;
    limit: number;
  };
  video?: ResolvedVideo;
}
