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
  kind?: 'text' | 'audio' | 'error';
  track?: ResolvedTrack;
}
