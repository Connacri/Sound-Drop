import { useCallback, useEffect, useState } from 'react';
import { BotConfigGuide } from './components/BotConfigGuide.tsx';
import { ExtractionHistory } from './components/ExtractionHistory.tsx';
import { ExtractorWorkspace } from './components/ExtractorWorkspace.tsx';
import { StatusStrip } from './components/StatusStrip.tsx';
import { TelegramSimulator } from './components/TelegramSimulator.tsx';
import { TopBar } from './components/TopBar.tsx';
import type {
  ActiveTab,
  BotStatus,
  ExtractionRecord,
  ResolvedPlaylist,
  ResolvedTrack,
  ResolvedVideo,
  SimulatorChatItem,
} from './types/bot.ts';

const DEFAULT_BOT_STATUS: BotStatus = {
  configured: false,
  running: false,
  mode: 'polling',
  webhookUrl: null,
  username: null,
  firstName: null,
  startedAt: null,
  lastError: null,
  processedCount: 0,
};

function currentTimeLabel(): string {
  return new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
}

function createInitialSimulatorMessages(): SimulatorChatItem[] {
  return [
    {
      id: 'welcome-1',
      sender: 'bot',
      kind: 'text',
      text: 'Bienvenue sur SoundDrop Bot.\n\nEnvoyez un lien SoundCloud ou Spotify (morceau, playlist ou album) pour recevoir les MP3, ou n’importe quel lien de site vidéo (YouTube, Facebook, TikTok, Instagram, X, Vimeo, Reddit, etc.) pour recevoir le MP4.',
      timestamp: currentTimeLabel(),
    },
  ];
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('extractor');
  const [botStatus, setBotStatus] = useState<BotStatus>(DEFAULT_BOT_STATUS);
  const [history, setHistory] = useState<ExtractionRecord[]>([]);

  const [urlInput, setUrlInput] = useState('');
  const [resolvedTrack, setResolvedTrack] = useState<ResolvedTrack | null>(null);
  const [resolvedPlaylist, setResolvedPlaylist] =
    useState<ResolvedPlaylist | null>(null);
  const [resolvedVideo, setResolvedVideo] = useState<ResolvedVideo | null>(null);
  const [isResolving, setIsResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  const [simMessages, setSimMessages] = useState<SimulatorChatItem[]>(
    createInitialSimulatorMessages
  );
  const [isSimSending, setIsSimSending] = useState(false);

  const fetchBotStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/bot/status');
      if (res.ok) {
        const data = (await res.json()) as BotStatus;
        setBotStatus(data);
      }
    } catch {
      // Keep current status on transient error
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/history');
      if (res.ok) {
        const data = (await res.json()) as { items?: ExtractionRecord[] };
        if (Array.isArray(data.items)) {
          setHistory(data.items);
        }
      }
    } catch {
      // Keep current history
    }
  }, []);

  useEffect(() => {
    void fetchBotStatus();
    void fetchHistory();
  }, [fetchBotStatus, fetchHistory]);

  const handleResolveUrl = useCallback(
    async (cleanUrl: string) => {
      setIsResolving(true);
      setResolveError(null);
      try {
        const res = await fetch('/api/soundcloud/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: cleanUrl }),
        });
        const data = (await res.json()) as {
          kind?: 'track' | 'playlist' | 'video';
          track?: ResolvedTrack;
          playlist?: ResolvedPlaylist;
          video?: ResolvedVideo;
          error?: string;
        };

        if (!res.ok) {
          setResolvedTrack(null);
          setResolvedPlaylist(null);
          setResolvedVideo(null);
          setResolveError(
            data.error || 'Impossible de récupérer ce lien.'
          );
          return;
        }

        if (data.kind === 'video' && data.video) {
          setResolvedTrack(null);
          setResolvedPlaylist(null);
          setResolvedVideo(data.video);
          return;
        }

        if (data.kind === 'playlist' && data.playlist) {
          setResolvedTrack(null);
          setResolvedVideo(null);
          setResolvedPlaylist(data.playlist);
          return;
        }

        if (data.track) {
          setResolvedPlaylist(null);
          setResolvedVideo(null);
          setResolvedTrack(data.track);
          return;
        }

        setResolvedTrack(null);
        setResolvedPlaylist(null);
        setResolvedVideo(null);
        setResolveError(data.error || 'Impossible de récupérer ce lien.');
      } catch {
        setResolvedTrack(null);
        setResolvedPlaylist(null);
        setResolvedVideo(null);
        setResolveError(
          'Erreur réseau lors de la connexion au serveur.'
        );
      } finally {
        setIsResolving(false);
      }
    },
    []
  );

  const handleSendSimulatorMessage = useCallback(
    async (text: string) => {
      const userMsg: SimulatorChatItem = {
        id: `u-${Date.now()}`,
        sender: 'user',
        kind: 'text',
        text,
        timestamp: currentTimeLabel(),
      };
      setSimMessages((prev) => [...prev, userMsg]);
      setIsSimSending(true);

      try {
        const res = await fetch('/api/simulator/message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        const data = (await res.json()) as {
          kind?: 'text' | 'audio' | 'playlist' | 'video' | 'error';
          replyText?: string;
          track?: ResolvedTrack;
          playlist?: ResolvedPlaylist;
          video?: ResolvedVideo;
          error?: string;
        };

        const botMsg: SimulatorChatItem = {
          id: `b-${Date.now()}`,
          sender: 'bot',
          kind: data.kind || (res.ok ? 'text' : 'error'),
          text:
            data.replyText ||
            data.error ||
            'Une erreur est survenue lors du traitement.',
          track: data.track,
          playlist: data.playlist,
          video: data.video,
          timestamp: currentTimeLabel(),
        };
        setSimMessages((prev) => [...prev, botMsg]);
        void fetchHistory();
      } catch {
        setSimMessages((prev) => [
          ...prev,
          {
            id: `b-err-${Date.now()}`,
            sender: 'bot',
            kind: 'error',
            text: 'Impossible de joindre le serveur pour traiter cette commande.',
            timestamp: currentTimeLabel(),
          },
        ]);
      } finally {
        setIsSimSending(false);
      }
    },
    [fetchHistory]
  );

  const handleToggleBot = useCallback(async (action: 'start' | 'stop') => {
    const res = await fetch('/api/bot/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = (await res.json()) as BotStatus & { error?: string };
    if (res.ok) {
      setBotStatus(data);
    } else if (data.error) {
      setBotStatus((prev) => ({ ...prev, lastError: data.error ?? null }));
    }
  }, []);

  const handleQuickTest = useCallback(() => {
    const sample = 'https://soundcloud.com/forss/flickermood';
    setActiveTab('extractor');
    setUrlInput(sample);
    void handleResolveUrl(sample);
  }, [handleResolveUrl]);

  const handleOpenInSimulator = useCallback(
    (url: string) => {
      setActiveTab('simulator');
      void handleSendSimulatorMessage(url);
    },
    [handleSendSimulatorMessage]
  );

  return (
    <div id="top" className="min-h-screen bg-[#FAF9F6] text-[#161615]">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onQuickTest={handleQuickTest}
      />

      <main className="mx-auto max-w-[1200px] space-y-8 px-4 py-8 sm:px-6">
        <StatusStrip
          botStatus={botStatus}
          extractionCount={history.length + botStatus.processedCount}
        />

        {activeTab === 'extractor' && (
          <>
            <ExtractorWorkspace
              urlInput={urlInput}
              onUrlInputChange={setUrlInput}
              resolvedTrack={resolvedTrack}
              resolvedPlaylist={resolvedPlaylist}
              resolvedVideo={resolvedVideo}
              onTrackResolved={setResolvedTrack}
              botStatus={botStatus}
              onDownloadTriggered={() => void fetchHistory()}
              onOpenInSimulator={handleOpenInSimulator}
              isResolving={isResolving}
              onResolveUrl={handleResolveUrl}
              errorMessage={resolveError}
              onClearError={() => setResolveError(null)}
            />

            <ExtractionHistory
              records={history}
              onLoadUrl={(url) => {
                setUrlInput(url);
                void handleResolveUrl(url);
              }}
              onQuickTest={handleQuickTest}
            />
          </>
        )}

        {activeTab === 'simulator' && (
          <TelegramSimulator
            messages={simMessages}
            botStatus={botStatus}
            isSending={isSimSending}
            onSendMessage={handleSendSimulatorMessage}
            onResetChat={() => setSimMessages(createInitialSimulatorMessages())}
          />
        )}

        {activeTab === 'config' && (
          <BotConfigGuide
            botStatus={botStatus}
            onRefreshStatus={fetchBotStatus}
            onToggleBot={handleToggleBot}
          />
        )}
      </main>

      <footer className="mt-12 border-t border-[#E6E4DF] bg-white">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-[#63605A] sm:px-6">
          <span>
            SoundDrop Bot — Extracteur Audio &amp; Vidéo + Bot Telegram
          </span>
          <span>
            Utilisation personnelle uniquement, dans le respect des droits
            d’auteur.
          </span>
        </div>
      </footer>
    </div>
  );
}
