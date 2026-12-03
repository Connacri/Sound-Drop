import {
  AlertCircle,
  Download,
  Film,
  FolderArchive,
  Loader2,
  Music,
  RotateCcw,
  Send,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { buildApiUrl } from '../lib/apiConfig.ts';
import {
  describeDetectedMediaUrl,
  formatDurationMs,
} from '../lib/soundcloudUrl.ts';
import type { BotStatus, SimulatorChatItem } from '../types/bot.ts';
import { ArtworkThumb } from './ArtworkThumb.tsx';

interface TelegramSimulatorProps {
  messages: SimulatorChatItem[];
  botStatus: BotStatus;
  apiBaseUrl: string;
  isSending: boolean;
  onSendMessage: (text: string) => Promise<void>;
  onNextPlaylistBatch?: (playlist: NonNullable<SimulatorChatItem['playlist']>, nextOffset: number) => void;
  onResetChat: () => void;
}

export function TelegramSimulator({
  messages,
  botStatus,
  apiBaseUrl,
  isSending,
  onSendMessage,
  onNextPlaylistBatch,
  onResetChat,
}: TelegramSimulatorProps) {
  const [draft, setDraft] = useState('');
  const [selectedVideoFormats, setSelectedVideoFormats] = useState<
    Record<string, 'mp4' | 'mp3'>
  >({});
  const threadContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (threadContainerRef.current) {
      threadContainerRef.current.scrollTop = threadContainerRef.current.scrollHeight;
    }
  }, [messages.length, isSending]);

  const botHandle = botStatus.username
    ? `@${botStatus.username}`
    : '@SoundDropBot';
  const detectedHint = describeDetectedMediaUrl(draft);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || isSending) return;
    setDraft('');
    await onSendMessage(text);
  };

  return (
    <section
      aria-labelledby="simulator-heading"
      className="mx-auto max-w-[920px] overflow-hidden rounded-xl border border-[#E6E4DF] bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E6E4DF] px-6 py-4">
        <div>
          <h1
            id="simulator-heading"
            className="font-display text-xl font-bold text-[#161615]"
          >
            Simulateur de conversation Telegram
          </h1>
          <p className="mt-0.5 text-xs text-[#63605A]">
            Testez <span className="font-mono">/start</span>,{' '}
            <span className="font-mono">/help</span> ou envoyez n’importe quel
            lien SoundCloud, Spotify ou site vidéo web ({botHandle}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {botStatus.username && (
            <a
              href={`https://t.me/${botStatus.username}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#0284C7] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#0369A1]"
            >
              <span>🚀 OPEN DOWNLOADER BOT</span>
            </a>
          )}
          <button
            type="button"
            onClick={onResetChat}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#D8D5CE] bg-white px-3.5 py-2 text-xs font-medium text-[#161615] whitespace-nowrap shrink-0 hover:bg-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Réinitialiser</span>
          </button>
        </div>
      </div>

      <div
        ref={threadContainerRef}
        aria-live="polite"
        data-testid="simulator-thread"
        className="min-h-[380px] max-h-[520px] space-y-4 overflow-y-auto bg-[#EDF1F5] p-5 sm:p-6"
      >
        {messages.map((msg) => {
          const isUser = msg.sender === 'user';
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${
                isUser ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm sm:max-w-[75%] ${
                  isUser
                    ? 'rounded-br-sm bg-[#DDF4C8] text-[#161615]'
                    : msg.kind === 'error'
                      ? 'rounded-bl-sm border border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
                      : 'rounded-bl-sm bg-white text-[#161615]'
                }`}
              >
                {msg.kind === 'error' && (
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C]">
                    <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Lien non valide</span>
                  </div>
                )}

                {msg.video ? (() => {
                  const chosenFormat = selectedVideoFormats[msg.id];
                  const isMp3 = chosenFormat === 'mp3';
                  const isMp4 = chosenFormat === 'mp4';

                  return (
                  <div className="space-y-3" data-testid="simulator-video-bubble">
                    <div className="flex items-center gap-3">
                      <ArtworkThumb
                        src={msg.video.thumbnailUrl}
                        alt={`Miniature de ${msg.video.title}`}
                        sizeClass="h-14 w-14"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-[#161615]">
                          {msg.video.title}
                        </p>
                        <p className="truncate text-xs text-[#63605A]">
                          {msg.video.uploader}
                          {msg.video.durationMs > 0 && (
                            <>
                              {' '}
                              ·{' '}
                              <span className="font-mono tabular-nums">
                                {formatDurationMs(msg.video.durationMs)}
                              </span>
                            </>
                          )}{' '}
                          · {msg.video.resolutionLabel}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-[#F0EEE9] pt-2">
                      <p className="text-xs font-medium text-[#161615]">
                        Choisissez le format de téléchargement :
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedVideoFormats((prev) => ({
                              ...prev,
                              [msg.id]: 'mp4',
                            }))
                          }
                          aria-pressed={isMp4}
                          className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                            isMp4
                              ? 'bg-[#0284C7] text-white'
                              : 'bg-[#EDF1F5] text-[#0284C7] hover:bg-[#E0EBF5]'
                          }`}
                        >
                          <Film className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>🎬 MP4 (Vidéo)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedVideoFormats((prev) => ({
                              ...prev,
                              [msg.id]: 'mp3',
                            }))
                          }
                          aria-pressed={isMp3}
                          className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                            isMp3
                              ? 'bg-[#D43E00] text-white'
                              : 'bg-[#EDF1F5] text-[#D43E00] hover:bg-[#FCEEE8]'
                          }`}
                        >
                          <Music className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>🎵 MP3 (Audio)</span>
                        </button>
                      </div>
                    </div>

                    {isMp4 && (
                      <>
                        <video
                          controls
                          preload="none"
                          playsInline
                          poster={msg.video.thumbnailUrl ?? undefined}
                          src={buildApiUrl(
                            `/api/video/download?url=${encodeURIComponent(
                              msg.video.permalinkUrl
                            )}&inline=1`,
                            apiBaseUrl
                          )}
                          className="max-h-56 w-full min-w-[220px] rounded-lg bg-[#161615]"
                          aria-label={`Lire la vidéo ${msg.video.title}`}
                        />
                        <div className="flex items-center justify-between gap-2 border-t border-[#F0EEE9] pt-2">
                          <span className="text-xs text-[#63605A]">
                            {msg.video.formatLabel}
                          </span>
                          <a
                            href={buildApiUrl(
                              `/api/video/download?url=${encodeURIComponent(
                                msg.video.permalinkUrl
                              )}`,
                              apiBaseUrl
                            )}
                            download
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] hover:underline"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Télécharger MP4</span>
                          </a>
                        </div>
                      </>
                    )}

                    {isMp3 && (
                      <>
                        <audio
                          controls
                          preload="none"
                          src={buildApiUrl(
                            `/api/video/download?url=${encodeURIComponent(
                              msg.video.permalinkUrl
                            )}&audio=1&inline=1`,
                            apiBaseUrl
                          )}
                          className="h-9 w-full min-w-[220px]"
                          aria-label={`Écouter l’audio MP3 de ${msg.video.title}`}
                        />
                        <div className="flex items-center justify-between gap-2 border-t border-[#F0EEE9] pt-2">
                          <span className="text-xs text-[#63605A]">
                            MP3 extrait (192 kbps)
                          </span>
                          <a
                            href={buildApiUrl(
                              `/api/video/download?url=${encodeURIComponent(
                                msg.video.permalinkUrl
                              )}&audio=1`,
                              apiBaseUrl
                            )}
                            download
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D43E00] hover:underline"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Télécharger MP3</span>
                          </a>
                        </div>
                      </>
                    )}
                  </div>
                  );
                })() : msg.playlist ? (() => {
                  const batchOffset = msg.playlistBatch?.offset ?? 0;
                  const batchLimit = msg.playlistBatch?.limit ?? 20;
                  const batchTracks = msg.playlist.tracks.slice(
                    batchOffset,
                    batchOffset + batchLimit
                  );
                  const batchEnd = batchOffset + batchTracks.length;
                  const remainingCount = Math.max(
                    0,
                    msg.playlist.tracks.length - batchEnd
                  );
                  const nextCount = Math.min(20, remainingCount);
                  const nextEnd = batchEnd + nextCount;
                  const alreadyContinued = messages.some(
                    (later) =>
                      later.playlist?.permalinkUrl === msg.playlist?.permalinkUrl &&
                      (later.playlistBatch?.offset ?? 0) >= batchEnd
                  );

                  return (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      <ArtworkThumb
                        src={msg.playlist.artworkUrl}
                        alt={`Pochette de ${msg.playlist.title}`}
                        sizeClass="h-14 w-14"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-[#161615]">
                          {msg.playlist.title}
                        </p>
                        <p className="truncate text-xs text-[#63605A]">
                          {msg.playlist.artist} ·{' '}
                          <span className="font-mono tabular-nums">
                            {batchOffset + 1}–{batchEnd} /{' '}
                            {msg.playlist.tracks.length} morceaux
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="max-h-64 space-y-1.5 overflow-y-auto border-t border-[#F0EEE9] pt-2">
                      {batchTracks.map((item) => (
                        <div
                          key={`${item.index}-${item.id}`}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="min-w-0 truncate text-[#161615]">
                            <span className="font-mono text-[#8A867E]">
                              {String(item.index).padStart(2, '0')}.
                            </span>{' '}
                            {item.artist} — {item.title}
                          </span>
                          {item.downloadable ? (
                            <a
                              href={buildApiUrl(
                                `/api/soundcloud/download?url=${encodeURIComponent(
                                  item.permalinkUrl
                                )}`,
                                apiBaseUrl
                              )}
                              download
                              className="shrink-0 font-semibold text-[#D43E00] hover:underline"
                            >
                              MP3
                            </a>
                          ) : (
                            <span className="shrink-0 text-[#8A867E]">—</span>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F0EEE9] pt-2">
                      <span className="text-xs text-[#63605A]">
                        Lot {batchOffset + 1}–{batchEnd}
                      </span>
                      <a
                        href={buildApiUrl(
                          `/api/playlist/download?url=${encodeURIComponent(
                            msg.playlist.permalinkUrl
                          )}&offset=${batchOffset}&limit=${batchLimit}`,
                          apiBaseUrl
                        )}
                        download
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D43E00] hover:underline"
                      >
                        <FolderArchive className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Télécharger ZIP ({batchOffset + 1}–{batchEnd})</span>
                      </a>
                    </div>

                    {remainingCount > 0 ? (
                      <button
                        type="button"
                        disabled={alreadyContinued}
                        onClick={() =>
                          onNextPlaylistBatch?.(msg.playlist!, batchEnd)
                        }
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0284C7] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0369A1] disabled:cursor-default disabled:bg-[#E2E8F0] disabled:text-[#64748B]"
                      >
                        <span>
                          {alreadyContinued
                            ? `Suite envoyée (${batchEnd + 1}–${nextEnd})`
                            : `▶️ Envoyer les ${nextCount} suivants (${batchEnd + 1}–${nextEnd} / ${msg.playlist.tracks.length})`}
                        </span>
                      </button>
                    ) : (
                      <p className="text-center text-[11px] font-medium text-[#15803D]">
                        Toute la playlist a été affichée jusqu’au bout.
                      </p>
                    )}
                  </div>
                  );
                })() : msg.track ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      <ArtworkThumb
                        src={msg.track.artworkUrl}
                        alt={`Pochette de ${msg.track.title}`}
                        sizeClass="h-14 w-14"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-[#161615]">
                          {msg.track.title}
                        </p>
                        <p className="truncate text-xs text-[#63605A]">
                          {msg.track.artist} ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatDurationMs(msg.track.durationMs)}
                          </span>
                        </p>
                      </div>
                    </div>

                    <audio
                      controls
                      preload="none"
                      src={buildApiUrl(
                        `/api/soundcloud/download?url=${encodeURIComponent(
                          msg.track.permalinkUrl
                        )}&inline=1`,
                        apiBaseUrl
                      )}
                      className="h-9 w-full min-w-[220px]"
                      aria-label={`Écouter ${msg.track.title}`}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F0EEE9] pt-2">
                      <span className="text-xs text-[#63605A]">
                        {msg.track.formatLabel}
                      </span>
                      <a
                        href={buildApiUrl(
                          `/api/soundcloud/download?url=${encodeURIComponent(
                            msg.track.permalinkUrl
                          )}`,
                          apiBaseUrl
                        )}
                        download
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D43E00] hover:underline"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Télécharger MP3</span>
                      </a>
                    </div>
                  </div>
                ) : (
                  <p className="whitespace-pre-line leading-relaxed">
                    {msg.text}
                  </p>
                )}

                <p className="mt-1.5 text-right font-mono text-[10px] tabular-nums text-[#63605A]">
                  {msg.timestamp}
                </p>
              </div>
            </div>
          );
        })}

        {isSending && (
          <div className="flex items-start">
            <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm bg-white px-4 py-3 text-xs font-medium text-[#63605A]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D43E00]" aria-hidden="true" />
              <span>Le bot extrait le média...</span>
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-[#E6E4DF] bg-white px-5 py-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-[#63605A]">Raccourcis :</span>
          <button
            type="button"
            disabled={isSending}
            onClick={() => void onSendMessage('/start')}
            className="rounded-md border border-[#D8D5CE] bg-[#FAF9F6] px-2.5 py-1 font-mono text-xs text-[#161615] hover:bg-[#F2F0EC] disabled:opacity-50"
          >
            /start
          </button>
          <button
            type="button"
            disabled={isSending}
            onClick={() => void onSendMessage('/help')}
            className="rounded-md border border-[#D8D5CE] bg-[#FAF9F6] px-2.5 py-1 font-mono text-xs text-[#161615] hover:bg-[#F2F0EC] disabled:opacity-50"
          >
            /help
          </button>
          <button
            type="button"
            disabled={isSending}
            onClick={() =>
              void onSendMessage('https://soundcloud.com/forss/flickermood')
            }
            className="rounded-md border border-[#D8D5CE] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#D43E00] hover:bg-[#F2F0EC] disabled:opacity-50"
          >
            Exemple SoundCloud
          </button>
          <button
            type="button"
            disabled={isSending}
            onClick={() =>
              void onSendMessage(
                'https://open.spotify.com/track/2aJDlirz6v2a4HREki98cP'
              )
            }
            className="rounded-md border border-[#D8D5CE] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#15803D] hover:bg-[#F2F0EC] disabled:opacity-50"
          >
            Exemple Spotify
          </button>
          <button
            type="button"
            disabled={isSending}
            onClick={() =>
              void onSendMessage('https://soundcloud.com/forss/sets/soulhack')
            }
            className="rounded-md border border-[#D8D5CE] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#D43E00] hover:bg-[#F2F0EC] disabled:opacity-50"
          >
            Playlist SoundCloud
          </button>
          <button
            type="button"
            disabled={isSending}
            onClick={() =>
              void onSendMessage(
                'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'
              )
            }
            className="rounded-md border border-[#D8D5CE] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#15803D] hover:bg-[#F2F0EC] disabled:opacity-50"
          >
            Playlist Spotify
          </button>
          <button
            type="button"
            disabled={isSending}
            onClick={() =>
              void onSendMessage(
                'https://www.tiktok.com/@tiktok/video/7106594312292453675'
              )
            }
            className="rounded-md border border-[#D8D5CE] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#F2F0EC] disabled:opacity-50"
          >
            Vidéo TikTok
          </button>
          <button
            type="button"
            disabled={isSending}
            onClick={() =>
              void onSendMessage(
                'https://www.facebook.com/watch/?v=10153231379946729'
              )
            }
            className="rounded-md border border-[#D8D5CE] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#F2F0EC] disabled:opacity-50"
          >
            Vidéo Facebook
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-1.5">
          <div className="flex gap-3">
            <label htmlFor="simulator-message-input" className="sr-only">
              Message ou lien audio/vidéo à envoyer au bot
            </label>
            <input
              id="simulator-message-input"
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Collez n’importe quel lien audio ou vidéo (SoundCloud, Spotify, YouTube, TikTok, X, Vimeo, site web...), ou tapez /help"
              className="min-h-[44px] flex-1 rounded-lg border border-[#D8D5CE] bg-[#FAF9F6] px-3.5 py-2 text-sm text-[#161615] placeholder:text-[#8A867E] focus:border-[#D43E00] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={isSending || !draft.trim()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#D43E00] px-5 py-2 text-sm font-semibold text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#B83600] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Envoyer</span>
            </button>
          </div>
          {detectedHint && (
            <p
              className={`text-xs font-medium ${
                detectedHint.kind === 'video'
                  ? 'text-[#1D4ED8]'
                  : detectedHint.platform === 'spotify'
                    ? 'text-[#15803D]'
                    : 'text-[#D43E00]'
              }`}
            >
              Détection auto : {detectedHint.label}
            </p>
          )}
        </form>
      </div>
    </section>
  );
}
