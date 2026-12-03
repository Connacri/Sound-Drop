import { AlertTriangle, CheckCircle2, PauseCircle } from 'lucide-react';
import type { BotStatus } from '../types/bot.ts';

interface StatusStripProps {
  botStatus: BotStatus;
  extractionCount: number;
}

export function StatusStrip({ botStatus, extractionCount }: StatusStripProps) {
  const renderBotState = () => {
    if (!botStatus.configured) {
      return (
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#B45309]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Token requis</span>
        </span>
      );
    }
    if (botStatus.running) {
      return (
        <span className="inline-flex max-w-full items-center gap-1.5 text-sm font-semibold text-[#15803D]">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">
            {botStatus.username ? `@${botStatus.username} actif` : 'Bot actif'}
          </span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#63605A]">
        <PauseCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>En pause</span>
      </span>
    );
  };

  return (
    <section
      aria-label="Synthèse du service"
      className="grid grid-cols-2 rounded-xl border border-[#E6E4DF] bg-white lg:grid-cols-4"
    >
      <div className="min-w-0 border-r border-b border-[#E6E4DF] px-5 py-4 lg:border-b-0">
        <p className="text-xs font-medium text-[#63605A]">Bot Telegram</p>
        <div className="mt-1 min-w-0">{renderBotState()}</div>
      </div>

      <div className="border-b border-[#E6E4DF] px-5 py-4 lg:border-r lg:border-b-0">
        <p className="text-xs font-medium text-[#63605A]">Extractions session</p>
        <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#161615]">
          {extractionCount}
        </p>
      </div>

      <div className="border-r border-[#E6E4DF] px-5 py-4">
        <p className="text-xs font-medium text-[#63605A]">Sortie audio</p>
        <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#161615]">
          MP3 · 192 kbps
        </p>
      </div>

      <div className="px-5 py-4">
        <p className="text-xs font-medium text-[#63605A]">Playlists &amp; taille</p>
        <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#161615]">
          Par 20 · Illimité
        </p>
      </div>
    </section>
  );
}
