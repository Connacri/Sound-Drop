import { AlertCircle, CheckCircle2, Download, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildApiUrl } from '../lib/apiConfig.ts';
import {
  describeDetectedMediaUrl,
  formatBytes,
  formatDurationMs,
} from '../lib/soundcloudUrl.ts';
import type { ExtractionRecord } from '../types/bot.ts';

interface ExtractionHistoryProps {
  records: ExtractionRecord[];
  apiBaseUrl: string;
  onLoadUrl: (url: string) => void;
  onQuickTest: () => void;
}

type HistoryFilter = 'all' | 'web' | 'simulateur' | 'telegram' | 'error';

export function ExtractionHistory({
  records,
  apiBaseUrl,
  onLoadUrl,
  onQuickTest,
}: ExtractionHistoryProps) {
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((item) => {
      if (filter === 'error' && item.status !== 'error') return false;
      if (
        filter !== 'all' &&
        filter !== 'error' &&
        item.source !== filter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.artist.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q)
      );
    });
  }, [records, filter, searchQuery]);

  const filterOptions: Array<{ id: HistoryFilter; label: string }> = [
    { id: 'all', label: 'Tous' },
    { id: 'web', label: 'Web' },
    { id: 'simulateur', label: 'Simulateur' },
    { id: 'telegram', label: 'Telegram' },
    { id: 'error', label: 'Erreurs' },
  ];

  const formatSourceLabel = (source: ExtractionRecord['source']) => {
    if (source === 'telegram') return 'Telegram';
    if (source === 'simulateur') return 'Simulateur';
    return 'Web';
  };

  const formatTime = (iso: string) => {
    try {
      return new Intl.DateTimeFormat('fr-FR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date(iso));
    } catch {
      return '--:--';
    }
  };

  return (
    <section
      aria-labelledby="history-heading"
      className="rounded-xl border border-[#E6E4DF] bg-white p-6"
    >
      <div className="flex flex-col justify-between gap-4 border-b border-[#E6E4DF] pb-5 lg:flex-row lg:items-center">
        <div>
          <h2
            id="history-heading"
            className="font-display text-lg font-bold text-[#161615]"
          >
            Journal des extractions
          </h2>
          <p className="mt-0.5 text-xs text-[#63605A]">
            Suivi en temps réel des médias demandés via l’interface web, le
            simulateur et le bot Telegram.
          </p>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8A867E]"
              aria-hidden="true"
            />
            <label htmlFor="history-search" className="sr-only">
              Filtrer l’historique par titre ou artiste
            </label>
            <input
              id="history-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrer par titre ou artiste..."
              className="min-h-[40px] w-full rounded-lg border border-[#D8D5CE] bg-[#FAF9F6] py-2 pr-3 pl-9 text-xs text-[#161615] placeholder:text-[#8A867E] focus:border-[#D43E00] focus:bg-white focus:outline-none sm:w-48"
            />
          </div>

          <div
            role="group"
            aria-label="Filtrer par source"
            className="flex flex-nowrap items-center gap-1 overflow-x-auto rounded-lg bg-[#F2F0EC] p-1 shrink-0"
          >
            {filterOptions.map((opt) => {
              const active = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  aria-pressed={active}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 ${
                    active
                      ? 'bg-white text-[#161615] shadow-xs'
                      : 'text-[#63605A] hover:text-[#161615]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {filteredRecords.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-sm font-medium text-[#161615]">
            {records.length === 0
              ? 'Aucune extraction enregistrée pour cette session'
              : 'Aucun résultat ne correspond à ce filtre'}
          </p>
          <p className="mt-1 text-xs text-[#63605A]">
            {records.length === 0
              ? 'Lancez un téléchargement ou testez un lien dans le simulateur pour voir apparaître l’historique.'
              : 'Modifiez votre recherche ou sélectionnez "Tous".'}
          </p>
          {records.length === 0 && (
            <button
              type="button"
              onClick={onQuickTest}
              className="mt-4 inline-flex min-h-[40px] items-center rounded-lg bg-[#D43E00] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B83600]"
            >
              Tester avec un morceau SoundCloud
            </button>
          )}
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E6E4DF] text-xs font-semibold text-[#63605A]">
                <th className="py-2.5 pr-4">Média</th>
                <th className="py-2.5 pr-4">Source</th>
                <th className="py-2.5 pr-4">Statut</th>
                <th className="py-2.5 pr-4 text-right">Durée</th>
                <th className="py-2.5 pr-4 text-right">Taille</th>
                <th className="py-2.5 pr-4 text-right">Heure</th>
                <th className="py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEE9]">
              {filteredRecords.map((item) => (
                <tr key={item.id} className="hover:bg-[#FAF9F6]">
                  <td className="py-3 pr-4">
                    <button
                      type="button"
                      onClick={() => onLoadUrl(item.url)}
                      className="text-left hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D43E00]"
                    >
                      <span className="block font-medium text-[#161615]">
                        {item.title}
                      </span>
                      <span className="block text-xs text-[#63605A]">
                        {item.artist}
                      </span>
                    </button>
                  </td>
                  <td className="py-3 pr-4 text-xs text-[#63605A]">
                    {formatSourceLabel(item.source)}
                  </td>
                  <td className="py-3 pr-4">
                    {item.status === 'success' ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Prêt</span>
                      </span>
                    ) : (
                      <span
                        title={item.errorMessage ?? undefined}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B91C1C]"
                      >
                        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Erreur</span>
                      </span>
                    )}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono text-xs tabular-nums text-[#161615]">
                    {item.durationMs > 0 ? formatDurationMs(item.durationMs) : '—'}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono text-xs tabular-nums text-[#63605A]">
                    {item.sizeBytes ? formatBytes(item.sizeBytes) : '—'}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono text-xs tabular-nums text-[#63605A]">
                    {formatTime(item.createdAt)}
                  </td>
                  <td className="py-3 text-right">
                    {item.status === 'success' ? (() => {
                      const hint = describeDetectedMediaUrl(item.url);
                      const isVideo = hint?.kind === 'video';
                      const isPlaylist = hint?.kind === 'playlist';
                      if (isVideo) {
                        const mp4Href = buildApiUrl(
                          `/api/video/download?url=${encodeURIComponent(item.url)}`,
                          apiBaseUrl
                        );
                        const mp3Href = buildApiUrl(
                          `/api/video/download?url=${encodeURIComponent(item.url)}&audio=1`,
                          apiBaseUrl
                        );
                        return (
                          <div className="inline-flex items-center justify-end gap-3">
                            <a
                              href={mp4Href}
                              download
                              aria-label={`Télécharger ${item.title} en MP4`}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] whitespace-nowrap hover:underline"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>MP4</span>
                            </a>
                            <a
                              href={mp3Href}
                              download
                              aria-label={`Télécharger ${item.title} en MP3`}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#D43E00] whitespace-nowrap hover:underline"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>MP3</span>
                            </a>
                          </div>
                        );
                      }
                      const rawPath = isPlaylist
                        ? `/api/playlist/download?url=${encodeURIComponent(item.url)}`
                        : `/api/soundcloud/download?url=${encodeURIComponent(item.url)}`;
                      const href = buildApiUrl(rawPath, apiBaseUrl);
                      const formatLabel = isPlaylist ? 'ZIP' : 'MP3';
                      return (
                        <a
                          href={href}
                          download
                          aria-label={`Télécharger ${item.title} en ${formatLabel}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#D43E00] whitespace-nowrap hover:underline"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formatLabel}</span>
                        </a>
                      );
                    })() : (
                      <span className="text-xs text-[#8A867E]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
