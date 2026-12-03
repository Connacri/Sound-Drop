import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  PauseCircle,
  Play,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { DEFAULT_RENDER_API_URL } from '../lib/apiConfig.ts';
import type { BotStatus } from '../types/bot.ts';

interface BotConfigGuideProps {
  botStatus: BotStatus;
  apiBaseUrl: string;
  apiConnected: boolean | null;
  onSaveApiBaseUrl: (nextUrl: string) => void;
  onRefreshStatus: () => Promise<void>;
  onToggleBot: (action: 'start' | 'stop') => Promise<void>;
}

const SETUP_STEPS = [
  {
    number: '01.',
    title: 'Créer le bot sur Telegram avec @BotFather',
    description:
      'Ouvrez @BotFather dans Telegram, exécutez la commande /newbot, choisissez un nom (ex. SoundDrop) puis un identifiant se terminant par "bot", et copiez le jeton généré.',
  },
  {
    number: '02.',
    title: 'Pousser le projet sur GitHub',
    description:
      'Exportez ou poussez ce dépôt sur GitHub (les fichiers Dockerfile et render.yaml sont déjà inclus, et .gitignore protège vos fichiers .env locaux).',
  },
  {
    number: '03.',
    title: 'Déployer sur Render en mode Webhook',
    description:
      'Sur Render, créez un Blueprint (ou Web Service Docker) relié à votre dépôt GitHub et renseignez TELEGRAM_BOT_TOKEN dans les variables d’environnement. Render injecte automatiquement RENDER_EXTERNAL_URL, ce qui active le webhook /api/telegram/webhook. Optionnel : ajoutez YTDLP_COOKIES_B64 si YouTube ou Instagram demandent une vérification anti-bot depuis l’IP serveur.',
  },
  {
    number: '04.',
    title: 'Déployer l’interface web sur GitHub Pages (optionnel)',
    description:
      'Le workflow .github/workflows/deploy-pages.yml déploie automatiquement l’interface statique sur GitHub Pages à chaque push sur main. Si votre backend tourne sur Render à une autre URL, ajoutez la variable VITE_API_BASE_URL dans GitHub (Settings → Secrets and variables → Actions → Variables) ou saisissez-la ci-dessus.',
  },
  {
    number: '05.',
    title: 'Activer Force Subscribe (optionnel)',
    description:
      'Ajoutez le bot comme administrateur de votre groupe et de votre chaîne Telegram, puis renseignez FORCE_SUB_GROUP_ID, FORCE_SUB_GROUP_URL, FORCE_SUB_CHANNEL_ID et FORCE_SUB_CHANNEL_URL sur Render. Le bot vérifiera les deux abonnements via getChatMember avant chaque téléchargement.',
  },
  {
    number: '06.',
    title: 'Envoyer un lien audio, playlist ou vidéo au bot',
    description:
      'Ouvrez votre bot sur Telegram, tapez /start puis envoyez n’importe quel lien SoundCloud (titre ou /sets/), Spotify (track, playlist ou album), YouTube, Facebook, TikTok, Instagram ou tout autre site contenant une vidéo publique. Le bot détecte automatiquement le média et renvoie MP3 ou MP4.',
  },
];

export function BotConfigGuide({
  botStatus,
  apiBaseUrl,
  apiConnected,
  onSaveApiBaseUrl,
  onRefreshStatus,
  onToggleBot,
}: BotConfigGuideProps) {
  const [isToggling, setIsToggling] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [apiUrlDraft, setApiUrlDraft] = useState(apiBaseUrl);

  useEffect(() => {
    setApiUrlDraft(apiBaseUrl);
  }, [apiBaseUrl]);

  const handleApiSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSaveApiBaseUrl(apiUrlDraft);
  };

  const handleToggle = async () => {
    setIsToggling(true);
    try {
      await onToggleBot(botStatus.running ? 'stop' : 'start');
    } finally {
      setIsToggling(false);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await onRefreshStatus();
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1000px] space-y-8">
      <section
        aria-labelledby="bot-server-status-heading"
        className="rounded-xl border border-[#E6E4DF] bg-white p-6 sm:p-8"
      >
        <div className="flex flex-col justify-between gap-4 border-b border-[#E6E4DF] pb-6 sm:flex-row sm:items-center">
          <div>
            <h1
              id="bot-server-status-heading"
              className="font-display text-2xl font-bold tracking-tight text-[#161615]"
            >
              Configuration du bot Telegram
            </h1>
            <p className="mt-1 text-sm text-[#63605A]">
              État en direct du service Telegram connecté à ce serveur.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={isRefreshing}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#D8D5CE] bg-white px-4 py-2 text-xs font-medium text-[#161615] whitespace-nowrap shrink-0 hover:bg-[#FAF9F6] disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Actualiser</span>
            </button>

            <button
              type="button"
              onClick={() => void handleToggle()}
              disabled={!botStatus.configured || isToggling}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#D43E00] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#B83600] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isToggling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : botStatus.running ? (
                <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {botStatus.running ? 'Mettre le bot en pause' : 'Démarrer le bot'}
              </span>
            </button>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs font-medium text-[#63605A]">
              Secret serveur (TELEGRAM_BOT_TOKEN)
            </dt>
            <dd className="mt-1.5">
              {botStatus.configured ? (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#15803D]">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Configuré</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#B45309]">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  <span>Non configuré</span>
                </span>
              )}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium text-[#63605A]">
              Mode de réception
            </dt>
            <dd className="mt-1.5 font-mono text-sm font-medium text-[#161615]">
              {botStatus.mode === 'webhook' ? 'Webhook (Render)' : 'Long Polling'}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium text-[#63605A]">
              Compte Telegram connecté
            </dt>
            <dd className="mt-1.5 font-mono text-sm font-medium text-[#161615]">
              {botStatus.username ? `@${botStatus.username}` : 'Aucun bot actif'}
            </dd>
          </div>

          <div>
            <dt className="text-xs font-medium text-[#63605A]">
              Morceaux envoyés sur Telegram
            </dt>
            <dd className="mt-1.5 font-mono text-sm font-semibold tabular-nums text-[#161615]">
              {botStatus.processedCount}
            </dd>
          </div>
        </dl>

        <div className="mt-6 border-t border-[#E6E4DF] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-[#63605A]">
                Protection Force Subscribe (Groupe + Chaîne)
              </p>
              <p className="mt-0.5 text-xs text-[#63605A]">
                {botStatus.forceSubscribe?.enabled
                  ? `Actif (${[
                      botStatus.forceSubscribe.groupConfigured ? 'Groupe' : null,
                      botStatus.forceSubscribe.channelConfigured ? 'Chaîne' : null,
                    ]
                      .filter(Boolean)
                      .join(' + ')}) — vérifié avant chaque téléchargement`
                  : 'Désactivé — ajoutez FORCE_SUB_GROUP_ID et FORCE_SUB_CHANNEL_ID côté serveur pour l’activer'}
              </p>
            </div>
            {botStatus.forceSubscribe?.enabled ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Protégé</span>
              </span>
            ) : (
              <span className="text-xs font-medium text-[#63605A]">
                Optionnel
              </span>
            )}
          </div>
        </div>

        <div className="mt-6 border-t border-[#E6E4DF] pt-5">
          <form onSubmit={handleApiSubmit} className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="remote-api-url-input"
                className="text-xs font-medium text-[#63605A]"
              >
                Serveur API backend (GitHub Pages → Render)
              </label>
              <span className="text-xs font-medium text-[#63605A]">
                {apiConnected === true
                  ? 'Connecté'
                  : apiConnected === false
                    ? 'Hors ligne ou en veille'
                    : 'Vérification...'}
              </span>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="remote-api-url-input"
                type="url"
                value={apiUrlDraft}
                onChange={(e) => setApiUrlDraft(e.target.value)}
                placeholder={`Origine locale (ou ${DEFAULT_RENDER_API_URL})`}
                className="min-h-[40px] flex-1 rounded-lg border border-[#D8D5CE] bg-[#FAF9F6] px-3 py-2 font-mono text-xs text-[#161615] placeholder:text-[#8A867E] focus:border-[#D43E00] focus:bg-white focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#D8D5CE] bg-white px-3.5 py-2 text-xs font-medium text-[#161615] whitespace-nowrap hover:bg-[#FAF9F6]"
                >
                  Appliquer
                </button>
                {apiBaseUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setApiUrlDraft('');
                      onSaveApiBaseUrl('');
                    }}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#D8D5CE] bg-[#FAF9F6] px-3.5 py-2 text-xs font-medium text-[#63605A] whitespace-nowrap hover:text-[#161615]"
                  >
                    Origine locale
                  </button>
                )}
              </div>
            </div>
            <p className="text-xs text-[#63605A]">
              Laissez vide sur Render ou en local. Sur GitHub Pages, l’application
              utilise automatiquement{' '}
              <span className="font-mono">{DEFAULT_RENDER_API_URL}</span> (ou la
              variable GitHub <span className="font-mono">VITE_API_BASE_URL</span>
              ).
            </p>
          </form>
        </div>

        {!botStatus.configured && (
          <div className="mt-6 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4 text-sm text-[#92400E]">
            Pour activer le bot réel sur Telegram, ajoutez la variable{' '}
            <span className="font-mono font-semibold">TELEGRAM_BOT_TOKEN</span>{' '}
            dans les Secrets de votre espace AI Studio puis redémarrez le
            serveur. En attendant, l’extracteur web et le simulateur Telegram
            fonctionnent déjà avec de vrais liens SoundCloud, Spotify et tout
            site vidéo public.
          </div>
        )}

        {botStatus.lastError && (
          <div
            role="alert"
            className="mt-6 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]"
          >
            Dernière erreur signalée : {botStatus.lastError}
          </div>
        )}
      </section>

      <section
        aria-labelledby="setup-guide-heading"
        className="rounded-xl border border-[#E6E4DF] bg-white p-6 sm:p-8"
      >
        <h2
          id="setup-guide-heading"
          className="font-display text-lg font-bold text-[#161615]"
        >
          Mise en service étape par étape
        </h2>

        <ol className="mt-6 divide-y divide-[#E6E4DF]">
          {SETUP_STEPS.map((step) => (
            <li
              key={step.number}
              className="grid grid-cols-1 gap-2 py-5 first:pt-0 last:pb-0 sm:grid-cols-12 sm:gap-6"
            >
              <div className="font-mono text-sm font-semibold text-[#D43E00] sm:col-span-1">
                {step.number}
              </div>
              <div className="sm:col-span-11">
                <h3 className="font-display text-base font-semibold text-[#161615]">
                  {step.title}
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-[#63605A]">
                  {step.description}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section
        aria-labelledby="supported-links-heading"
        className="rounded-xl border border-[#E6E4DF] bg-white p-6 sm:p-8"
      >
        <h2
          id="supported-links-heading"
          className="font-display text-lg font-bold text-[#161615]"
        >
          Liens pris en charge et règles automatiques
        </h2>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E6E4DF] text-xs font-semibold text-[#63605A]">
                <th className="py-3 pr-4">Type de lien ou situation</th>
                <th className="py-3 pr-4">Exemple</th>
                <th className="py-3">Comportement du bot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EEE9] text-[#161615]">
              <tr>
                <td className="py-3 pr-4 font-medium">Morceau SoundCloud</td>
                <td className="py-3 pr-4 font-mono text-xs text-[#63605A]">
                  soundcloud.com/artiste/titre
                </td>
                <td className="py-3 text-[#63605A]">
                  Télécharge le flux audio, tague ID3 + pochette, renvoie le MP3.
                </td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium">
                  Lien partagé SoundCloud
                </td>
                <td className="py-3 pr-4 font-mono text-xs text-[#63605A]">
                  on.soundcloud.com/abc123
                </td>
                <td className="py-3 text-[#63605A]">
                  Résout la redirection vers SoundCloud puis extrait le MP3.
                </td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium">Morceau Spotify</td>
                <td className="py-3 pr-4 font-mono text-xs text-[#63605A]">
                  open.spotify.com/track/...
                </td>
                <td className="py-3 text-[#63605A]">
                  Récupère titre, artiste et pochette Spotify puis associe le
                  flux audio SoundCloud correspondant en MP3.
                </td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium">Lien court Spotify</td>
                <td className="py-3 pr-4 font-mono text-xs text-[#63605A]">
                  spotify.link/abc123
                </td>
                <td className="py-3 text-[#63605A]">
                  Résout la redirection vers le morceau Spotify avant extraction.
                </td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium">
                  Playlist ou album (SoundCloud &amp; Spotify)
                </td>
                <td className="py-3 pr-4 font-mono text-xs text-[#63605A]">
                  soundcloud.com/…/sets/… · open.spotify.com/playlist/…
                </td>
                <td className="py-3 text-[#63605A]">
                  Sur Telegram : envoi des MP3 par tranches de 20 titres avec un
                  bouton « 20 suivants » jusqu’à la fin complète de la
                  playlist. Sur le web : navigation par tranches de 20, ZIP par
                  lot de 20 ou archive ZIP complète sans limite.
                </td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium">
                  Vidéo (YouTube, Facebook, TikTok, Instagram &amp; tout site web)
                </td>
                <td className="py-3 pr-4 font-mono text-xs text-[#63605A]">
                  youtube.com · fb.watch · tiktok.com · x.com · vimeo.com · reddit.com · …
                </td>
                <td className="py-3 text-[#63605A]">
                  Accepte tous les domaines publics contenant une vidéo (flux
                  directs, HLS ou plateformes sociales). Sur Telegram et sur le
                  web : lecture directe et téléchargement MP4 ou audio MP3 sans
                  plafond de durée ou de taille côté serveur. Variable
                  optionnelle <span className="font-mono">YTDLP_COOKIES_B64</span>{' '}
                  si YouTube/Instagram exigent une session depuis l’hébergeur.
                </td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium">Fichiers volumineux</td>
                <td className="py-3 pr-4 font-mono text-xs text-[#63605A]">
                  DJ set long ou vidéo HD longue durée
                </td>
                <td className="py-3 text-[#63605A]">
                  Aucune limite logicielle imposée côté serveur (seule la
                  capacité de l’API Telegram s’applique si vous n’utilisez pas
                  un serveur Bot API local).
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
