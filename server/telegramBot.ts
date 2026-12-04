import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { Bot, InlineKeyboard, InputFile, type Context } from 'grammy';
import {
  formatDurationMs,
  isVideoPlatform,
  parseAndValidateMediaUrl,
} from '../src/lib/soundcloudUrl.ts';
import type {
  ResolvedPlaylist,
  VideoSeriesEpisode,
  VideoSeriesInfo,
} from '../src/types/bot.ts';
import { addExtractionRecord } from './historyStore.ts';
import {
  PLAYLIST_BATCH_SIZE,
  resolveCanonicalMediaUrl,
  resolvePlaylistAnyPlatform,
} from './playlistService.ts';
import { formatTelegramCaption } from './soundcloudHydration.ts';
import { downloadTrackMp3AnyPlatform } from './trackService.ts';
import {
  DownloadFailure,
  formatVideoTelegramCaption,
  getVideoPlatformLabel,
} from './videoMeta.ts';
import {
  downloadVideoMedia,
  hasConfiguredYtDlpCookies,
  resolveVideoMetadata,
} from './videoService.ts';
import {
  buildForceSubscribePrompt,
  FORCE_SUB_VERIFY_CALLBACK,
  ForceSubscribeService,
  parseForceSubscribeConfig,
  type ChatInviteUrlFetcher,
  type ChatMemberFetcher,
} from './forceSubscribe.ts';
import {
  deriveWebhookSecret,
  isValidWebhookSecretHeader,
  resolveWebAppUrl,
  resolveWebhookBaseUrl,
  UpdateDeduplicator,
} from './webhookUtils.ts';

export type BotTransportMode = 'webhook' | 'polling';

export interface TelegramBotStatus {
  configured: boolean;
  running: boolean;
  mode: BotTransportMode;
  webhookUrl: string | null;
  username: string | null;
  firstName: string | null;
  startedAt: string | null;
  lastError: string | null;
  processedCount: number;
  forceSubscribe: {
    enabled: boolean;
    groupConfigured: boolean;
    channelConfigured: boolean;
  };
}

let botInstance: Bot | null = null;
let botInitPromise: Promise<Bot> | null = null;
let botRunning = false;
let botMode: BotTransportMode = 'polling';
let botWebhookUrl: string | null = null;
let botWebhookSecret: string | null = null;
let botUsername: string | null = null;
let botFirstName: string | null = null;
let botStartedAt: string | null = null;
let botLastError: string | null = null;
let botProcessedCount = 0;

const updateDeduplicator = new UpdateDeduplicator(300);
const forceSubscribeService = new ForceSubscribeService({ ttlMs: 15_000 });

interface PendingPlaylistSession {
  url: string;
  chatId: number;
  createdAt: number;
}

interface PendingSeriesSession {
  series: VideoSeriesInfo;
  currentVideoUrl: string;
  allowSingleCurrent: boolean;
  streamUnavailableReason?: string;
  chatId: number;
  createdAt: number;
  selectedIndices: Set<number>;
  page: number;
  activeQueue?: VideoSeriesEpisode[];
  activeFormat?: 'mp4' | 'mp3';
}

const pendingPlaylistSessions = new Map<string, PendingPlaylistSession>();
const pendingVideoSessions = new Map<string, PendingPlaylistSession>();
const pendingSeriesSessions = new Map<string, PendingSeriesSession>();
const PLAYLIST_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function createPlaylistSession(url: string, chatId: number): string {
  const now = Date.now();
  for (const [key, session] of pendingPlaylistSessions.entries()) {
    if (now - session.createdAt > PLAYLIST_SESSION_TTL_MS) {
      pendingPlaylistSessions.delete(key);
    }
  }
  const token = crypto.randomBytes(6).toString('hex');
  pendingPlaylistSessions.set(token, { url, chatId, createdAt: now });
  return token;
}

function createVideoSession(url: string, chatId: number): string {
  const now = Date.now();
  for (const [key, session] of pendingVideoSessions.entries()) {
    if (now - session.createdAt > PLAYLIST_SESSION_TTL_MS) {
      pendingVideoSessions.delete(key);
    }
  }
  const token = crypto.randomBytes(6).toString('hex');
  pendingVideoSessions.set(token, { url, chatId, createdAt: now });
  return token;
}

function createSeriesSession(
  series: VideoSeriesInfo,
  currentVideoUrl: string,
  allowSingleCurrent: boolean,
  chatId: number,
  streamUnavailableReason?: string
): string {
  const now = Date.now();
  for (const [key, session] of pendingSeriesSessions.entries()) {
    if (now - session.createdAt > PLAYLIST_SESSION_TTL_MS) {
      pendingSeriesSessions.delete(key);
    }
  }
  const token = crypto.randomBytes(6).toString('hex');
  const selectedIndices = new Set<number>();
  if (series.currentEpisodeIndex) {
    selectedIndices.add(series.currentEpisodeIndex);
  }
  pendingSeriesSessions.set(token, {
    series,
    currentVideoUrl,
    allowSingleCurrent,
    streamUnavailableReason,
    chatId,
    createdAt: now,
    selectedIndices,
    page: 0,
  });
  return token;
}

function sanitizeErrorForLogs(err: unknown, token?: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (token && token.length > 6) {
    return raw.split(token).join('[TOKEN_MASQUÉ]');
  }
  return raw;
}

function formatTelegramUploadError(err: unknown, token?: string): string {
  const raw = sanitizeErrorForLogs(err, token);
  const lower = raw.toLowerCase();
  if (lower.includes('413') || lower.includes('too big') || lower.includes('entity too large')) {
    return 'Le serveur Telegram a refusé ce fichier en raison de sa taille. Téléchargez-le directement depuis l’interface web.';
  }
  return raw;
}

export function getWelcomeMessage(): string {
  return [
    'Bienvenue sur SoundDrop Bot.',
    '',
    'Envoyez un lien SoundCloud ou Spotify (morceau, playlist, album) pour recevoir vos MP3, ou n’importe quel lien de site vidéo (YouTube, Facebook, TikTok, Instagram, X, Vimeo, Reddit, etc.) pour recevoir la vidéo en MP4.',
    '',
    'Commandes disponibles :',
    '/start — Afficher le message de bienvenue',
    '/help — Formats acceptés et fonctionnement',
  ].join('\n');
}

export function getHelpMessage(): string {
  return [
    'Aide SoundDrop Bot :',
    '',
    '• Audio : morceaux et playlists SoundCloud (/sets/) et Spotify (/track/, /playlist/, /album/).',
    '• Vidéo MP4 / MP3 : YouTube, Facebook, TikTok, Instagram et tout site web contenant une vidéo publique.',
    '• Séries TikTok : détection automatique de tous les épisodes depuis un lien d’épisode ou de playlist, avec choix d’envoyer toute la série ou de sélectionner des épisodes précis.',
    '• Playlists & séries : envoi par tranches de 20 éléments avec bouton « 20 suivants » jusqu’au bout.',
    '• Aucune limite artificielle imposée sur la durée, la taille ou le nombre de titres.',
  ].join('\n');
}

export function getConfiguredBotToken(): string {
  return (
    process.env.TELEGRAM_BOT_TOKEN?.trim() ||
    process.env.TG_BOT_TOKEN?.trim() ||
    ''
  );
}

async function notifyAdmin(bot: Bot, text: string): Promise<void> {
  const adminChatId = process.env.ADMIN_CHAT_ID?.trim();
  if (!adminChatId) return;
  try {
    await bot.api.sendMessage(adminChatId, text.slice(0, 3500));
  } catch (err) {
    console.error(
      "Impossible de notifier l'admin Telegram:",
      sanitizeErrorForLogs(err)
    );
  }
}

async function handleDownloadFailureReport(params: {
  bot: Bot;
  err: unknown;
  url: string;
  token?: string;
}): Promise<string> {
  const { bot, err, url, token } = params;
  if (err instanceof DownloadFailure) {
    const safeTechnical = sanitizeErrorForLogs(
      new Error(err.technical || err.userMessage),
      token
    );
    console.warn(`Échec [${err.code}] ${url} | ${safeTechnical.slice(0, 300)}`);

    if (err.code === 'protected') {
      const cookiesConfigured = hasConfiguredYtDlpCookies();
      const is203009 =
        err.technical.includes('203009') ||
        err.technical.toLowerCase().includes('short drama') ||
        err.userMessage.includes('203009');
      const label = is203009 ? '203009' : 'Contenu protégé';
      await notifyAdmin(
        bot,
        cookiesConfigured
          ? `${label} sur ${url}\nCookies présents mais refusés : à ré-exporter ?`
          : `${label} sur ${url}\nAucun cookie configuré (YTDLP_COOKIES_B64 absent).`
      );
    }

    return err.userMessage;
  }

  return formatTelegramUploadError(err, token);
}

export function getBotStatus(): TelegramBotStatus {
  const configured = Boolean(getConfiguredBotToken());
  const webhookBase = resolveWebhookBaseUrl(process.env);
  const fsConfig = parseForceSubscribeConfig(process.env);
  return {
    configured,
    running: botRunning,
    mode: webhookBase ? 'webhook' : botMode,
    webhookUrl: webhookBase ? `${webhookBase}/api/telegram/webhook` : botWebhookUrl,
    username: botUsername,
    firstName: botFirstName,
    startedAt: botStartedAt,
    lastError: botLastError,
    processedCount: botProcessedCount,
    forceSubscribe: {
      enabled: fsConfig.enabled,
      groupConfigured: Boolean(fsConfig.group),
      channelConfigured: Boolean(fsConfig.channel),
    },
  };
}

function registerHandlers(bot: Bot, token: string): void {
  const makeFetcher = (): ChatMemberFetcher => async (chatId, userId) => {
    const member = await bot.api.getChatMember(chatId, userId);
    return {
      status: member.status,
      is_member: 'is_member' in member ? Boolean(member.is_member) : undefined,
    };
  };

  const makeInviteFetcher = (): ChatInviteUrlFetcher => async (chatId) => {
    try {
      const chat = await bot.api.getChat(chatId);
      if ('invite_link' in chat && typeof chat.invite_link === 'string') {
        return chat.invite_link;
      }
      if ('username' in chat && typeof chat.username === 'string') {
        return `https://t.me/${chat.username}`;
      }
      return null;
    } catch {
      return null;
    }
  };

  // Centralized Force Subscribe protection middleware (commands, links, callbacks)
  bot.use(async (ctx, next) => {
    const config = parseForceSubscribeConfig(process.env);
    if (!config.enabled) {
      await next();
      return;
    }

    const userId = ctx.from?.id;
    if (!userId) {
      await next();
      return;
    }

    const fetcher = makeFetcher();
    const inviteFetcher = makeInviteFetcher();
    const isVerifyCallback =
      ctx.callbackQuery?.data === FORCE_SUB_VERIFY_CALLBACK;

    const checkResult = await forceSubscribeService.checkUserSubscription(
      config,
      fetcher,
      userId,
      { bypassCache: isVerifyCallback }
    );

    if (isVerifyCallback) {
      if (checkResult.allowed) {
        await ctx
          .answerCallbackQuery({
            text: 'Abonnement confirmé ! Vous pouvez utiliser le Downloader.',
          })
          .catch(() => {});

        const unlockedText = `✅ Abonnement confirmé !\n\n${getWelcomeMessage()}`;
        const welcomeMarkup = buildWelcomeKeyboard(bot, config);
        try {
          await ctx.editMessageText(unlockedText, {
            reply_markup: welcomeMarkup,
          });
        } catch {
          await ctx.reply(unlockedText, { reply_markup: welcomeMarkup });
        }
        return;
      }

      await ctx
        .answerCallbackQuery({
          text: 'Abonnement incomplet : rejoignez bien les canaux requis puis réessayez.',
          show_alert: true,
        })
        .catch(() => {});

      const prompt = await buildForceSubscribePrompt(
        config,
        checkResult,
        forceSubscribeService,
        inviteFetcher,
        { showStatusBreakdown: true }
      );
      try {
        await ctx.editMessageText(prompt.text, {
          reply_markup: prompt.reply_markup,
        });
      } catch {
        // Ignore "message is not modified" when user clicks twice without joining
      }
      return;
    }

    if (!checkResult.allowed) {
      if (ctx.callbackQuery) {
        await ctx
          .answerCallbackQuery({
            text: 'Abonnement requis pour utiliser le bot.',
            show_alert: true,
          })
          .catch(() => {});
      }

      const prompt = await buildForceSubscribePrompt(
        config,
        checkResult,
        forceSubscribeService,
        inviteFetcher
      );
      await ctx.reply(prompt.text, { reply_markup: prompt.reply_markup });
      return;
    }

    await next();
  });

  const buildWelcomeKeyboard = (
    targetBot: Bot,
    fsConfig = parseForceSubscribeConfig(process.env)
  ): InlineKeyboard => {
    const keyboard = new InlineKeyboard();
    const webAppUrl = resolveWebAppUrl(process.env);
    const uname = targetBot.botInfo?.username || botUsername;

    if (webAppUrl) {
      keyboard.webApp('✨ OPEN MEDIA CENTER', webAppUrl).row();
    }
    if (uname) {
      keyboard.url('🚀 OPEN DOWNLOADER', `https://t.me/${uname}`).row();
    }

    keyboard
      .text('🎧 Music Downloader', 'menu_music')
      .text('🎬 Video Downloader', 'menu_video')
      .row()
      .text('📂 Playlist Downloader', 'menu_playlist');

    if (fsConfig.channel?.inviteUrl || fsConfig.group?.inviteUrl) {
      keyboard.row();
      if (fsConfig.channel?.inviteUrl) {
        keyboard.url('📢 Join Our Channel', fsConfig.channel.inviteUrl);
      }
      if (fsConfig.group?.inviteUrl) {
        keyboard.url('👥 Join Our Community', fsConfig.group.inviteUrl);
      }
    }

    return keyboard;
  };

  bot.command('start', async (ctx) => {
    await ctx.reply(getWelcomeMessage(), {
      reply_markup: buildWelcomeKeyboard(bot),
    });
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(getHelpMessage(), {
      reply_markup: buildWelcomeKeyboard(bot),
    });
  });

  bot.callbackQuery('menu_music', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    await ctx.reply(
      '🎧 Music Downloader — Envoyez un lien SoundCloud ou Spotify (titre ou lien court) pour recevoir le MP3.'
    );
  });

  bot.callbackQuery('menu_video', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    await ctx.reply(
      '🎬 Video Downloader — Envoyez un lien YouTube, TikTok, Facebook, Instagram, X, Vimeo ou tout site vidéo : vous pourrez choisir 🎵 MP3 ou 🎬 MP4.'
    );
  });

  bot.callbackQuery('menu_playlist', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    await ctx.reply(
      '📂 Playlist Downloader — Envoyez un lien de playlist ou album SoundCloud/Spotify : je les enverrai par tranches de 20 avec le bouton « 20 suivants » jusqu’au bout.'
    );
  });

  bot.callbackQuery('start_downloading', async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {});
    await ctx.reply(
      '🎵 Envoyez-moi directement un lien SoundCloud, Spotify (morceau, playlist ou album), YouTube, TikTok, Facebook, Instagram ou tout autre lien vidéo public.'
    );
  });

  const verifyBeforeDownloadForChat = async (
    ctx: Context,
    chatId: number,
    messageId?: number
  ): Promise<boolean> => {
    const config = parseForceSubscribeConfig(process.env);
    if (!config.enabled || !ctx.from?.id) return true;
    const check = await forceSubscribeService.checkUserSubscription(
      config,
      makeFetcher(),
      ctx.from.id
    );
    if (check.allowed) return true;

    const prompt = await buildForceSubscribePrompt(
      config,
      check,
      forceSubscribeService,
      makeInviteFetcher()
    );
    if (messageId) {
      await ctx.api
        .editMessageText(chatId, messageId, prompt.text, {
          reply_markup: prompt.reply_markup,
        })
        .catch(async () => {
          await ctx.reply(prompt.text, { reply_markup: prompt.reply_markup });
        });
    } else {
      await ctx.reply(prompt.text, { reply_markup: prompt.reply_markup });
    }
    return false;
  };

  const sendPlaylistBatch = async (params: {
    ctx: Context;
    chatId: number;
    statusMessageId: number;
    playlist: ResolvedPlaylist;
    offset: number;
    sessionToken: string;
  }) => {
    const { ctx, chatId, statusMessageId, playlist, offset, sessionToken } = params;
    const downloadableTracks = playlist.tracks.filter((t) => t.downloadable);
    const skippedPre = playlist.tracks.filter((t) => !t.downloadable);

    if (downloadableTracks.length === 0) {
      await ctx.api.editMessageText(
        chatId,
        statusMessageId,
        `Aucun morceau téléchargeable trouvé dans « ${playlist.title} ».`
      );
      return;
    }

    const batch = downloadableTracks.slice(offset, offset + PLAYLIST_BATCH_SIZE);
    if (batch.length === 0) {
      pendingPlaylistSessions.delete(sessionToken);
      await ctx.api
        .editMessageText(
          chatId,
          statusMessageId,
          `Playlist « ${playlist.title} » déjà entièrement envoyée (${downloadableTracks.length}/${downloadableTracks.length} MP3).`
        )
        .catch(() => {});
      return;
    }

    const rangeStart = offset + 1;
    const rangeEnd = offset + batch.length;
    const introParts = [
      `Playlist « ${playlist.title} » — envoi des titres ${rangeStart} à ${rangeEnd} sur ${downloadableTracks.length}...`,
    ];

    await ctx.api
      .editMessageText(chatId, statusMessageId, introParts.join('\n'))
      .catch(() => {});

    let sentCount = 0;
    const failedNotes: string[] =
      offset === 0
        ? skippedPre.map((t) => `${t.title} (${t.statusNote || 'indisponible'})`)
        : [];

    for (const item of batch) {
      if (!(await verifyBeforeDownloadForChat(ctx, chatId, statusMessageId))) {
        return;
      }
      try {
        await ctx.api.sendChatAction(chatId, 'upload_document');
        const result = await downloadTrackMp3AnyPlatform(item.permalinkUrl);

        const caption = formatTelegramCaption(result.track);
        await ctx.api.sendAudio(
          chatId,
          new InputFile(result.buffer, result.filename),
          {
            title: result.track.title,
            performer: result.track.artist,
            duration: Math.max(1, Math.round(result.track.durationMs / 1000)),
            caption,
          }
        );

        sentCount += 1;
        botProcessedCount += 1;
        addExtractionRecord({
          source: 'telegram',
          status: 'success',
          url: result.track.permalinkUrl || item.permalinkUrl,
          title: result.track.title,
          artist: result.track.artist,
          durationMs: result.track.durationMs,
          sizeBytes: result.sizeBytes,
          artworkUrl: result.track.artworkUrl,
          errorMessage: null,
        });

        await new Promise((resolve) => setTimeout(resolve, 350));
      } catch (trackErr) {
        const reason = formatTelegramUploadError(trackErr, token);
        failedNotes.push(`${item.title} (${reason})`);
      }
    }

    const nextOffset = offset + batch.length;
    const remainingCount = Math.max(0, downloadableTracks.length - nextOffset);

    const summaryLines = [
      `Playlist « ${playlist.title} » — lot ${rangeStart}–${rangeEnd} terminé : ${sentCount}/${batch.length} MP3 envoyés (${rangeEnd}/${downloadableTracks.length} au total).`,
    ];

    if (failedNotes.length > 0) {
      const preview = failedNotes.slice(0, 5).join(' ; ');
      const extra =
        failedNotes.length > 5
          ? ` (+${failedNotes.length - 5} autre(s))`
          : '';
      summaryLines.push(`Ignorés : ${preview}${extra}`);
    }

    let replyMarkup: InlineKeyboard | undefined;
    if (remainingCount > 0) {
      const nextCount = Math.min(PLAYLIST_BATCH_SIZE, remainingCount);
      const nextEnd = nextOffset + nextCount;
      summaryLines.push(
        `Il reste ${remainingCount} morceau${remainingCount > 1 ? 'x' : ''}. Cliquez ci-dessous pour recevoir les ${nextCount} suivants :`
      );
      replyMarkup = new InlineKeyboard().text(
        `▶️ Envoyer les ${nextCount} suivants (${nextOffset + 1}–${nextEnd} / ${downloadableTracks.length})`,
        `pl_next:${sessionToken}:${nextOffset}`
      );
    } else {
      pendingPlaylistSessions.delete(sessionToken);
      summaryLines.push('Toute la playlist a été envoyée jusqu’au bout.');
    }

    // Send a fresh prompt at the bottom of the chat so the button appears after the 20 audios
    await ctx.api
      .sendMessage(chatId, summaryLines.join('\n'), {
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      })
      .catch(async () => {
        await ctx.api
          .editMessageText(chatId, statusMessageId, summaryLines.join('\n'), {
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          })
          .catch(() => {});
      });

    await ctx.api.deleteMessage(chatId, statusMessageId).catch(() => {});
  };

  bot.callbackQuery(/^pl_next:([a-f0-9]+):(\d+)$/, async (ctx) => {
    const match = ctx.match;
    const sessionToken = match[1];
    const offset = Number.parseInt(match[2], 10);
    const session = pendingPlaylistSessions.get(sessionToken);
    const chatId = ctx.chat?.id;

    if (!session || !chatId || session.chatId !== chatId || !Number.isInteger(offset) || offset < 0) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien de la playlist pour continuer.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }

    await ctx
      .answerCallbackQuery({
        text: `Envoi des 20 suivants à partir du titre ${offset + 1}...`,
      })
      .catch(() => {});

    // Remove the button on the previous prompt message to prevent duplicate clicks
    if (ctx.callbackQuery.message) {
      await ctx
        .editMessageReplyMarkup({ reply_markup: undefined })
        .catch(() => {});
    }

    const statusMsg = await ctx.reply(
      `Chargement de la suite de la playlist (à partir du titre ${offset + 1})...`
    );

    try {
      const playlist = await resolvePlaylistAnyPlatform(session.url);
      await sendPlaylistBatch({
        ctx,
        chatId,
        statusMessageId: statusMsg.message_id,
        playlist,
        offset,
        sessionToken,
      });
    } catch (err) {
      const message = formatTelegramUploadError(err, token);
      await ctx.api
        .editMessageText(
          chatId,
          statusMsg.message_id,
          `Impossible de charger la suite de la playlist : ${message}`
        )
        .catch(async () => {
          await ctx.reply(`Impossible de charger la suite de la playlist : ${message}`);
        });
    }
  });

  bot.callbackQuery(/^vid_dl:([a-f0-9]+):(mp4|mp3)$/, async (ctx) => {
    const match = ctx.match;
    const sessionToken = match[1];
    const chosenFormat = match[2] as 'mp4' | 'mp3';
    const session = pendingVideoSessions.get(sessionToken);
    const chatId = ctx.chat?.id;

    if (!session || !chatId || session.chatId !== chatId) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien vidéo pour choisir MP3 ou MP4.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }

    const audioOnly = chosenFormat === 'mp3';
    await ctx
      .answerCallbackQuery({
        text: audioOnly
          ? 'Extraction audio en MP3 en cours...'
          : 'Téléchargement de la vidéo en MP4 en cours...',
      })
      .catch(() => {});

    const messageId = ctx.callbackQuery.message?.message_id;
    if (messageId) {
      await ctx.api
        .editMessageText(
          chatId,
          messageId,
          audioOnly
            ? '🎵 Extraction de la piste audio en MP3 en cours...'
            : '🎬 Téléchargement de la vidéo en MP4 en cours...'
        )
        .catch(() => {});
    }

    try {
      await ctx.api.sendChatAction(
        chatId,
        audioOnly ? 'upload_document' : 'upload_video'
      );
      const vidResult = await downloadVideoMedia(session.url, {
        audioOnly,
        telegramTarget: true,
      });

      const caption = formatVideoTelegramCaption(vidResult.video);
      if (audioOnly) {
        await ctx.api.sendAudio(
          chatId,
          new InputFile(vidResult.buffer, vidResult.filename),
          {
            title: vidResult.video.title,
            performer: vidResult.video.uploader,
            duration:
              vidResult.video.durationMs > 0
                ? Math.max(1, Math.round(vidResult.video.durationMs / 1000))
                : undefined,
            caption,
          }
        );
      } else {
        await ctx.api.sendVideo(
          chatId,
          new InputFile(vidResult.buffer, vidResult.filename),
          {
            caption,
            duration:
              vidResult.video.durationMs > 0
                ? Math.max(1, Math.round(vidResult.video.durationMs / 1000))
                : undefined,
            supports_streaming: true,
          }
        );
      }

      botProcessedCount += 1;
      addExtractionRecord({
        source: 'telegram',
        status: 'success',
        url: vidResult.video.permalinkUrl || session.url,
        title: `${vidResult.video.title} (${getVideoPlatformLabel(vidResult.video.platform, vidResult.video.platformLabel)} · ${chosenFormat.toUpperCase()})`,
        artist: vidResult.video.uploader,
        durationMs: vidResult.video.durationMs,
        sizeBytes: vidResult.sizeBytes,
        artworkUrl: vidResult.video.thumbnailUrl,
        errorMessage: null,
      });

      if (messageId) {
        await ctx.api.deleteMessage(chatId, messageId).catch(() => {});
      }
    } catch (err) {
      const message = await handleDownloadFailureReport({
        bot,
        err,
        url: session.url,
        token,
      });
      addExtractionRecord({
        source: 'telegram',
        status: 'error',
        url: session.url,
        title: `Échec ${chosenFormat.toUpperCase()}`,
        artist: 'Vidéo',
        durationMs: 0,
        sizeBytes: null,
        artworkUrl: null,
        errorMessage: message,
      });

      if (messageId) {
        await ctx.api
          .editMessageText(
            chatId,
            messageId,
            `Impossible de télécharger en ${chosenFormat.toUpperCase()} : ${message}`
          )
          .catch(async () => {
            await ctx.reply(
              `Impossible de télécharger en ${chosenFormat.toUpperCase()} : ${message}`
            );
          });
      } else {
        await ctx.reply(
          `Impossible de télécharger en ${chosenFormat.toUpperCase()} : ${message}`
        );
      }
    }
  });

  const buildSeriesSummaryContent = (
    session: PendingSeriesSession,
    sessionToken: string
  ): { text: string; reply_markup: InlineKeyboard } => {
    const { series, allowSingleCurrent } = session;
    const total = series.episodes.length;
    const keyboard = new InlineKeyboard();

    if (allowSingleCurrent) {
      keyboard
        .text('🎬 Cet épisode (MP4)', `ser_one:${sessionToken}:mp4`)
        .text('🎵 Cet épisode (MP3)', `ser_one:${sessionToken}:mp3`)
        .row();
    }

    keyboard
      .text(`📦 Toute la série (${total} · MP4)`, `ser_all:${sessionToken}:mp4`)
      .text(`🎵 Toute la série (${total} · MP3)`, `ser_all:${sessionToken}:mp3`)
      .row()
      .text(`☑️ Choisir des épisodes (${total})`, `ser_pick:${sessionToken}:0`);

    const lines = [
      `📚 Série TikTok détectée : « ${series.title} »`,
      `Créateur : ${series.creator} · ${series.totalEpisodes} épisode${series.totalEpisodes > 1 ? 's' : ''}`,
    ];
    if (series.currentEpisodeIndex) {
      const currentEp = series.episodes.find(
        (ep) => ep.index === series.currentEpisodeIndex
      );
      if (currentEp) {
        lines.push(`Épisode actuel : #${currentEp.index} — ${currentEp.title.slice(0, 70)}`);
      }
    }
    if (session.streamUnavailableReason) {
      lines.push('', `⚠️ ${session.streamUnavailableReason}`);
    } else {
      lines.push(
        '',
        'Téléchargez cet épisode, toute la série (par lots de 20) ou choisissez des épisodes précis :'
      );
    }

    return { text: lines.join('\n'), reply_markup: keyboard };
  };

  const buildSeriesPickerContent = (
    session: PendingSeriesSession,
    sessionToken: string
  ): { text: string; reply_markup: InlineKeyboard } => {
    const { series, selectedIndices } = session;
    const total = series.episodes.length;
    const totalPages = Math.max(1, Math.ceil(total / PLAYLIST_BATCH_SIZE));
    const page = Math.min(Math.max(0, session.page), totalPages - 1);
    const start = page * PLAYLIST_BATCH_SIZE;
    const pageEpisodes = series.episodes.slice(start, start + PLAYLIST_BATCH_SIZE);

    const keyboard = new InlineKeyboard();
    pageEpisodes.forEach((ep, idx) => {
      const isChecked = selectedIndices.has(ep.index);
      const labelNum = ep.episodeNumber ?? ep.index;
      keyboard.text(
        `${isChecked ? '✅' : '⬜'} Ép. ${labelNum}${ep.isCurrentEpisode ? ' ★' : ''}`,
        `ser_tog:${sessionToken}:${ep.index}`
      );
      if ((idx + 1) % 4 === 0 || idx === pageEpisodes.length - 1) {
        keyboard.row();
      }
    });

    if (totalPages > 1) {
      if (page > 0) {
        keyboard.text('◀️ 20 préc.', `ser_pick:${sessionToken}:${page - 1}`);
      }
      if (page + 1 < totalPages) {
        keyboard.text('▶️ 20 suiv.', `ser_pick:${sessionToken}:${page + 1}`);
      }
      keyboard.row();
    }

    keyboard
      .text('✅ Tout (page)', `ser_selpage:${sessionToken}:${page}:1`)
      .text('⬜ Rien (page)', `ser_selpage:${sessionToken}:${page}:0`)
      .row()
      .text(
        selectedIndices.size === total
          ? `⬜ Tout décocher (${total})`
          : `☑️ Tout cocher (${total})`,
        `ser_selall:${sessionToken}:${page}:${selectedIndices.size === total ? '0' : '1'}`
      )
      .row();

    if (selectedIndices.size > 0) {
      keyboard
        .text(
          `🎬 Télécharger (${selectedIndices.size} · MP4)`,
          `ser_dl:${sessionToken}:mp4`
        )
        .text(
          `🎵 Télécharger (${selectedIndices.size} · MP3)`,
          `ser_dl:${sessionToken}:mp3`
        )
        .row();
    }

    keyboard.text('⬅️ Retour aux options', `ser_menu:${sessionToken}`);

    const listLines = pageEpisodes.map((ep) => {
      const mark = selectedIndices.has(ep.index) ? '✅' : '⬜';
      const labelNum = ep.episodeNumber ?? ep.index;
      const snippet =
        ep.title.length > 46 ? `${ep.title.slice(0, 43)}...` : ep.title;
      return `${mark} ${String(labelNum).padStart(2, '0')}. ${snippet}${ep.isCurrentEpisode ? ' (actuel)' : ''}`;
    });

    const header = [
      `☑️ Sélection d’épisodes — « ${series.title} »`,
      `Page ${page + 1}/${totalPages} (${start + 1}–${start + pageEpisodes.length} / ${total}) · ${selectedIndices.size} sélectionné${selectedIndices.size > 1 ? 's' : ''}`,
      '',
      ...listLines,
    ].join('\n');

    return { text: header, reply_markup: keyboard };
  };

  const sendSeriesBatch = async (params: {
    ctx: Context;
    chatId: number;
    statusMessageId: number;
    session: PendingSeriesSession;
    sessionToken: string;
    offset: number;
  }) => {
    const { ctx, chatId, statusMessageId, session, sessionToken, offset } = params;
    const queue = session.activeQueue || session.series.episodes;
    const chosenFormat = session.activeFormat || 'mp4';
    const audioOnly = chosenFormat === 'mp3';

    if (queue.length === 0) {
      await ctx.api
        .editMessageText(
          chatId,
          statusMessageId,
          'Aucun épisode sélectionné à envoyer.'
        )
        .catch(() => {});
      return;
    }

    const batch = queue.slice(offset, offset + PLAYLIST_BATCH_SIZE);
    if (batch.length === 0) {
      await ctx.api
        .editMessageText(
          chatId,
          statusMessageId,
          `Série « ${session.series.title} » déjà entièrement envoyée (${queue.length}/${queue.length}).`
        )
        .catch(() => {});
      return;
    }

    const rangeStart = offset + 1;
    const rangeEnd = offset + batch.length;
    await ctx.api
      .editMessageText(
        chatId,
        statusMessageId,
        `📚 Série « ${session.series.title} » — envoi des épisodes ${rangeStart} à ${rangeEnd} sur ${queue.length} (${chosenFormat.toUpperCase()})...`
      )
      .catch(() => {});

    let sentCount = 0;
    const failedNotes: string[] = [];

    for (const ep of batch) {
      if (!(await verifyBeforeDownloadForChat(ctx, chatId, statusMessageId))) {
        return;
      }
      try {
        await ctx.api.sendChatAction(
          chatId,
          audioOnly ? 'upload_document' : 'upload_video'
        );
        const vidResult = await downloadVideoMedia(ep.permalinkUrl, {
          audioOnly,
          telegramTarget: true,
        });

        const caption = [
          `📺 ${session.series.title} — Ép. ${ep.episodeNumber ?? ep.index}`,
          formatVideoTelegramCaption(vidResult.video),
        ].join('\n');

        if (audioOnly) {
          await ctx.api.sendAudio(
            chatId,
            new InputFile(vidResult.buffer, vidResult.filename),
            {
              title: vidResult.video.title || ep.title,
              performer: vidResult.video.uploader || session.series.creator,
              duration:
                vidResult.video.durationMs > 0
                  ? Math.max(1, Math.round(vidResult.video.durationMs / 1000))
                  : undefined,
              caption,
            }
          );
        } else {
          await ctx.api.sendVideo(
            chatId,
            new InputFile(vidResult.buffer, vidResult.filename),
            {
              caption,
              duration:
                vidResult.video.durationMs > 0
                  ? Math.max(1, Math.round(vidResult.video.durationMs / 1000))
                  : undefined,
              supports_streaming: true,
            }
          );
        }

        sentCount += 1;
        botProcessedCount += 1;
        addExtractionRecord({
          source: 'telegram',
          status: 'success',
          url: vidResult.video.permalinkUrl || ep.permalinkUrl,
          title: `${session.series.title} — Ép. ${ep.episodeNumber ?? ep.index} (${chosenFormat.toUpperCase()})`,
          artist: session.series.creator,
          durationMs: vidResult.video.durationMs,
          sizeBytes: vidResult.sizeBytes,
          artworkUrl: vidResult.video.thumbnailUrl || ep.thumbnailUrl,
          errorMessage: null,
        });

        await new Promise((resolve) => setTimeout(resolve, 350));
      } catch (epErr) {
        const reason = await handleDownloadFailureReport({
          bot,
          err: epErr,
          url: ep.permalinkUrl,
          token,
        });
        failedNotes.push(`Ép. ${ep.episodeNumber ?? ep.index} (${reason})`);
      }
    }

    const nextOffset = offset + batch.length;
    const remainingCount = Math.max(0, queue.length - nextOffset);

    const summaryLines = [
      `📚 Série « ${session.series.title} » — lot ${rangeStart}–${rangeEnd} terminé : ${sentCount}/${batch.length} ${chosenFormat.toUpperCase()} envoyés (${rangeEnd}/${queue.length} au total).`,
    ];

    if (failedNotes.length > 0) {
      const preview = failedNotes.slice(0, 4).join(' ; ');
      const extra =
        failedNotes.length > 4 ? ` (+${failedNotes.length - 4} autre(s))` : '';
      summaryLines.push(`Ignorés : ${preview}${extra}`);
    }

    let replyMarkup: InlineKeyboard | undefined;
    if (remainingCount > 0) {
      const nextCount = Math.min(PLAYLIST_BATCH_SIZE, remainingCount);
      const nextEnd = nextOffset + nextCount;
      summaryLines.push(
        `Il reste ${remainingCount} épisode${remainingCount > 1 ? 's' : ''}. Cliquez ci-dessous pour recevoir les ${nextCount} suivants :`
      );
      replyMarkup = new InlineKeyboard().text(
        `▶️ Envoyer les ${nextCount} suivants (${nextOffset + 1}–${nextEnd} / ${queue.length})`,
        `ser_next:${sessionToken}:${nextOffset}`
      );
    } else {
      summaryLines.push('Tous les épisodes demandés ont été envoyés jusqu’au bout.');
    }

    await ctx.api
      .sendMessage(chatId, summaryLines.join('\n'), {
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      })
      .catch(async () => {
        await ctx.api
          .editMessageText(chatId, statusMessageId, summaryLines.join('\n'), {
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          })
          .catch(() => {});
      });

    await ctx.api.deleteMessage(chatId, statusMessageId).catch(() => {});
  };

  bot.callbackQuery(/^ser_menu:([a-f0-9]+)$/, async (ctx) => {
    const sessionToken = ctx.match[1];
    const session = pendingSeriesSessions.get(sessionToken);
    const chatId = ctx.chat?.id;
    if (!session || !chatId || session.chatId !== chatId) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien de la série.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }
    await ctx.answerCallbackQuery().catch(() => {});
    const summary = buildSeriesSummaryContent(session, sessionToken);
    await ctx
      .editMessageText(summary.text, { reply_markup: summary.reply_markup })
      .catch(() => {});
  });

  bot.callbackQuery(/^ser_pick:([a-f0-9]+):(\d+)$/, async (ctx) => {
    const sessionToken = ctx.match[1];
    const page = Number.parseInt(ctx.match[2], 10);
    const session = pendingSeriesSessions.get(sessionToken);
    const chatId = ctx.chat?.id;
    if (!session || !chatId || session.chatId !== chatId) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien de la série.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }
    session.page = Number.isInteger(page) && page >= 0 ? page : 0;
    await ctx.answerCallbackQuery().catch(() => {});
    const picker = buildSeriesPickerContent(session, sessionToken);
    await ctx
      .editMessageText(picker.text, { reply_markup: picker.reply_markup })
      .catch(() => {});
  });

  bot.callbackQuery(/^ser_tog:([a-f0-9]+):(\d+)$/, async (ctx) => {
    const sessionToken = ctx.match[1];
    const epIndex = Number.parseInt(ctx.match[2], 10);
    const session = pendingSeriesSessions.get(sessionToken);
    const chatId = ctx.chat?.id;
    if (!session || !chatId || session.chatId !== chatId) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien de la série.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }
    if (session.selectedIndices.has(epIndex)) {
      session.selectedIndices.delete(epIndex);
    } else {
      session.selectedIndices.add(epIndex);
    }
    await ctx.answerCallbackQuery().catch(() => {});
    const picker = buildSeriesPickerContent(session, sessionToken);
    await ctx
      .editMessageText(picker.text, { reply_markup: picker.reply_markup })
      .catch(() => {});
  });

  bot.callbackQuery(/^ser_selpage:([a-f0-9]+):(\d+):(0|1)$/, async (ctx) => {
    const sessionToken = ctx.match[1];
    const page = Number.parseInt(ctx.match[2], 10);
    const select = ctx.match[3] === '1';
    const session = pendingSeriesSessions.get(sessionToken);
    const chatId = ctx.chat?.id;
    if (!session || !chatId || session.chatId !== chatId) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien de la série.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }
    session.page = Number.isInteger(page) && page >= 0 ? page : 0;
    const start = session.page * PLAYLIST_BATCH_SIZE;
    const slice = session.series.episodes.slice(start, start + PLAYLIST_BATCH_SIZE);
    for (const ep of slice) {
      if (select) {
        session.selectedIndices.add(ep.index);
      } else {
        session.selectedIndices.delete(ep.index);
      }
    }
    await ctx.answerCallbackQuery().catch(() => {});
    const picker = buildSeriesPickerContent(session, sessionToken);
    await ctx
      .editMessageText(picker.text, { reply_markup: picker.reply_markup })
      .catch(() => {});
  });

  bot.callbackQuery(/^ser_selall:([a-f0-9]+):(\d+):(0|1)$/, async (ctx) => {
    const sessionToken = ctx.match[1];
    const page = Number.parseInt(ctx.match[2], 10);
    const select = ctx.match[3] === '1';
    const session = pendingSeriesSessions.get(sessionToken);
    const chatId = ctx.chat?.id;
    if (!session || !chatId || session.chatId !== chatId) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien de la série.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }
    session.page = Number.isInteger(page) && page >= 0 ? page : 0;
    session.selectedIndices.clear();
    if (select) {
      for (const ep of session.series.episodes) {
        session.selectedIndices.add(ep.index);
      }
    }
    await ctx.answerCallbackQuery().catch(() => {});
    const picker = buildSeriesPickerContent(session, sessionToken);
    await ctx
      .editMessageText(picker.text, { reply_markup: picker.reply_markup })
      .catch(() => {});
  });

  bot.callbackQuery(/^ser_one:([a-f0-9]+):(mp4|mp3)$/, async (ctx) => {
    const sessionToken = ctx.match[1];
    const chosenFormat = ctx.match[2] as 'mp4' | 'mp3';
    const session = pendingSeriesSessions.get(sessionToken);
    const chatId = ctx.chat?.id;
    if (!session || !chatId || session.chatId !== chatId) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien TikTok.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }

    const audioOnly = chosenFormat === 'mp3';
    await ctx
      .answerCallbackQuery({
        text: audioOnly
          ? 'Extraction MP3 de l’épisode en cours...'
          : 'Téléchargement MP4 de l’épisode en cours...',
      })
      .catch(() => {});

    const messageId = ctx.callbackQuery.message?.message_id;
    if (messageId) {
      await ctx.api
        .editMessageText(
          chatId,
          messageId,
          audioOnly
            ? '🎵 Extraction audio MP3 de l’épisode en cours...'
            : '🎬 Téléchargement vidéo MP4 de l’épisode en cours...'
        )
        .catch(() => {});
    }

    try {
      await ctx.api.sendChatAction(
        chatId,
        audioOnly ? 'upload_document' : 'upload_video'
      );
      const vidResult = await downloadVideoMedia(session.currentVideoUrl, {
        audioOnly,
        telegramTarget: true,
      });
      const caption = formatVideoTelegramCaption(vidResult.video);
      if (audioOnly) {
        await ctx.api.sendAudio(
          chatId,
          new InputFile(vidResult.buffer, vidResult.filename),
          {
            title: vidResult.video.title,
            performer: vidResult.video.uploader,
            duration:
              vidResult.video.durationMs > 0
                ? Math.max(1, Math.round(vidResult.video.durationMs / 1000))
                : undefined,
            caption,
          }
        );
      } else {
        await ctx.api.sendVideo(
          chatId,
          new InputFile(vidResult.buffer, vidResult.filename),
          {
            caption,
            duration:
              vidResult.video.durationMs > 0
                ? Math.max(1, Math.round(vidResult.video.durationMs / 1000))
                : undefined,
            supports_streaming: true,
          }
        );
      }
      botProcessedCount += 1;
      addExtractionRecord({
        source: 'telegram',
        status: 'success',
        url: vidResult.video.permalinkUrl || session.currentVideoUrl,
        title: `${vidResult.video.title} (${chosenFormat.toUpperCase()})`,
        artist: vidResult.video.uploader,
        durationMs: vidResult.video.durationMs,
        sizeBytes: vidResult.sizeBytes,
        artworkUrl: vidResult.video.thumbnailUrl,
        errorMessage: null,
      });
      if (messageId) {
        await ctx.api.deleteMessage(chatId, messageId).catch(() => {});
      }
    } catch (err) {
      const message = await handleDownloadFailureReport({
        bot,
        err,
        url: session.currentVideoUrl,
        token,
      });
      if (messageId) {
        await ctx.api
          .editMessageText(
            chatId,
            messageId,
            `Impossible de télécharger cet épisode : ${message}`
          )
          .catch(async () => {
            await ctx.reply(`Impossible de télécharger cet épisode : ${message}`);
          });
      } else {
        await ctx.reply(`Impossible de télécharger cet épisode : ${message}`);
      }
    }
  });

  bot.callbackQuery(/^ser_all:([a-f0-9]+):(mp4|mp3)$/, async (ctx) => {
    const sessionToken = ctx.match[1];
    const chosenFormat = ctx.match[2] as 'mp4' | 'mp3';
    const session = pendingSeriesSessions.get(sessionToken);
    const chatId = ctx.chat?.id;
    const messageId = ctx.callbackQuery.message?.message_id;
    if (!session || !chatId || session.chatId !== chatId || !messageId) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien de la série.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }

    session.activeQueue = session.series.episodes;
    session.activeFormat = chosenFormat;
    await ctx
      .answerCallbackQuery({
        text: `Envoi de toute la série en ${chosenFormat.toUpperCase()}...`,
      })
      .catch(() => {});

    await sendSeriesBatch({
      ctx,
      chatId,
      statusMessageId: messageId,
      session,
      sessionToken,
      offset: 0,
    });
  });

  bot.callbackQuery(/^ser_dl:([a-f0-9]+):(mp4|mp3)$/, async (ctx) => {
    const sessionToken = ctx.match[1];
    const chosenFormat = ctx.match[2] as 'mp4' | 'mp3';
    const session = pendingSeriesSessions.get(sessionToken);
    const chatId = ctx.chat?.id;
    const messageId = ctx.callbackQuery.message?.message_id;
    if (!session || !chatId || session.chatId !== chatId || !messageId) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien de la série.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }

    const queue = session.series.episodes.filter((ep) =>
      session.selectedIndices.has(ep.index)
    );
    if (queue.length === 0) {
      await ctx
        .answerCallbackQuery({
          text: 'Sélectionnez au moins un épisode avant de télécharger.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }

    session.activeQueue = queue;
    session.activeFormat = chosenFormat;
    await ctx
      .answerCallbackQuery({
        text: `Envoi de ${queue.length} épisode(s) en ${chosenFormat.toUpperCase()}...`,
      })
      .catch(() => {});

    await sendSeriesBatch({
      ctx,
      chatId,
      statusMessageId: messageId,
      session,
      sessionToken,
      offset: 0,
    });
  });

  bot.callbackQuery(/^ser_next:([a-f0-9]+):(\d+)$/, async (ctx) => {
    const sessionToken = ctx.match[1];
    const offset = Number.parseInt(ctx.match[2], 10);
    const session = pendingSeriesSessions.get(sessionToken);
    const chatId = ctx.chat?.id;
    if (
      !session ||
      !chatId ||
      session.chatId !== chatId ||
      !Number.isInteger(offset) ||
      offset < 0
    ) {
      await ctx
        .answerCallbackQuery({
          text: 'Session expirée : renvoyez le lien de la série.',
          show_alert: true,
        })
        .catch(() => {});
      return;
    }

    await ctx
      .answerCallbackQuery({
        text: `Envoi des épisodes suivants à partir du #${offset + 1}...`,
      })
      .catch(() => {});

    if (ctx.callbackQuery.message) {
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    }

    const statusMsg = await ctx.reply(
      `📚 Chargement de la suite de la série (à partir de l’épisode ${offset + 1})...`
    );

    await sendSeriesBatch({
      ctx,
      chatId,
      statusMessageId: statusMsg.message_id,
      session,
      sessionToken,
      offset,
    });
  });

  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text.trim();
    if (text.startsWith('/')) {
      await ctx.reply(
        'Commande inconnue. Envoyez un lien SoundCloud/Spotify ou tapez /help.'
      );
      return;
    }

    const validation = parseAndValidateMediaUrl(text);
    if (!validation.valid) {
      await ctx.reply(validation.error);
      return;
    }

    const statusMsg = await ctx.reply(
      validation.mediaCategory === 'video'
        ? validation.platform === 'generic'
          ? 'Analyse de la vidéo web en cours...'
          : `Analyse de la vidéo ${validation.platform.toUpperCase()} en cours...`
        : validation.isPlaylist
          ? 'Analyse de la playlist en cours...'
          : validation.platform === 'spotify'
            ? 'Recherche et extraction du morceau Spotify en cours...'
            : 'Extraction du morceau en cours...'
    );

    const verifyBeforeDownload = async (): Promise<boolean> =>
      verifyBeforeDownloadForChat(ctx, ctx.chat.id, statusMsg.message_id);

    try {
      const canonical = await resolveCanonicalMediaUrl(validation.url);

      if (canonical.mediaCategory === 'video') {
        if (!(await verifyBeforeDownload())) return;
        const video = await resolveVideoMetadata(canonical.url);

        if (
          video.series &&
          video.series.episodes.length > 0 &&
          (video.series.episodes.length > 1 || canonical.isPlaylist)
        ) {
          const allowSingleCurrent = !canonical.isPlaylist;
          const seriesToken = createSeriesSession(
            video.series,
            video.permalinkUrl || canonical.url,
            allowSingleCurrent,
            ctx.chat.id,
            video.streamUnavailableReason
          );
          const session = pendingSeriesSessions.get(seriesToken)!;
          const summary = buildSeriesSummaryContent(session, seriesToken);

          await ctx.api
            .editMessageText(ctx.chat.id, statusMsg.message_id, summary.text, {
              reply_markup: summary.reply_markup,
            })
            .catch(async () => {
              await ctx.reply(summary.text, {
                reply_markup: summary.reply_markup,
              });
            });
          return;
        }

        const videoToken = createVideoSession(
          video.permalinkUrl || canonical.url,
          ctx.chat.id
        );

        const formatKeyboard = new InlineKeyboard()
          .text('🎵 MP3', `vid_dl:${videoToken}:mp3`)
          .text('🎬 MP4', `vid_dl:${videoToken}:mp4`);

        const details = [
          `🎬 ${video.uploader} — ${video.title}`,
          `Plateforme : ${getVideoPlatformLabel(video.platform, video.platformLabel)}${video.resolutionLabel ? ` · ${video.resolutionLabel}` : ''}`,
          ...(video.durationMs > 0
            ? [`Durée : ${formatDurationMs(video.durationMs)}`]
            : []),
          ...(video.streamUnavailableReason
            ? ['', `⚠️ ${video.streamUnavailableReason}`]
            : []),
          '',
          'Choisissez le format de téléchargement :',
        ].join('\n');

        await ctx.api
          .editMessageText(ctx.chat.id, statusMsg.message_id, details, {
            reply_markup: formatKeyboard,
          })
          .catch(async () => {
            await ctx.reply(details, { reply_markup: formatKeyboard });
          });
        return;
      }

      if (canonical.isPlaylist) {
        if (!(await verifyBeforeDownload())) return;
        const playlist = await resolvePlaylistAnyPlatform(canonical.url);
        const sessionToken = createPlaylistSession(
          playlist.permalinkUrl || canonical.url,
          ctx.chat.id
        );
        await sendPlaylistBatch({
          ctx,
          chatId: ctx.chat.id,
          statusMessageId: statusMsg.message_id,
          playlist,
          offset: 0,
          sessionToken,
        });
        return;
      }

      if (!(await verifyBeforeDownload())) return;
      await ctx.replyWithChatAction('upload_document');
      const result = await downloadTrackMp3AnyPlatform(canonical.url);

      const caption = formatTelegramCaption(result.track);
      await ctx.replyWithAudio(new InputFile(result.buffer, result.filename), {
        title: result.track.title,
        performer: result.track.artist,
        duration: Math.max(1, Math.round(result.track.durationMs / 1000)),
        caption,
      });

      botProcessedCount += 1;
      addExtractionRecord({
        source: 'telegram',
        status: 'success',
        url: result.track.permalinkUrl || canonical.url,
        title: result.track.title,
        artist: result.track.artist,
        durationMs: result.track.durationMs,
        sizeBytes: result.sizeBytes,
        artworkUrl: result.track.artworkUrl,
        errorMessage: null,
      });

      await ctx.api.deleteMessage(ctx.chat.id, statusMsg.message_id).catch(() => {});
    } catch (err) {
      const isClassified = err instanceof DownloadFailure;
      const message = await handleDownloadFailureReport({
        bot,
        err,
        url: validation.url,
        token,
      });
      if (!isClassified) {
        console.error(
          `Erreur inattendue pour ${validation.url}:`,
          sanitizeErrorForLogs(err, token)
        );
      }
      addExtractionRecord({
        source: 'telegram',
        status: 'error',
        url: validation.url,
        title: 'Échec de téléchargement',
        artist: isVideoPlatform(validation.platform)
          ? getVideoPlatformLabel(validation.platform, validation.host)
          : validation.platform === 'spotify'
            ? 'Spotify'
            : 'SoundCloud',
        durationMs: 0,
        sizeBytes: null,
        artworkUrl: null,
        errorMessage: message,
      });
      const replyText = isClassified
        ? message
        : `Impossible de traiter ce lien : ${message}`;
      await ctx.api
        .editMessageText(ctx.chat.id, statusMsg.message_id, replyText)
        .catch(async () => {
          await ctx.reply(replyText);
        });
    }
  });

  bot.catch((err) => {
    botLastError = sanitizeErrorForLogs(err.error, token);
  });
}

async function ensureBotInitialized(token: string): Promise<Bot> {
  if (botInstance) return botInstance;
  if (botInitPromise) return botInitPromise;

  botInitPromise = (async () => {
    const bot = new Bot(token);
    registerHandlers(bot, token);
    await bot.init();
    botUsername = bot.botInfo.username ?? null;
    botFirstName = bot.botInfo.first_name ?? null;
    botInstance = bot;
    return bot;
  })();

  try {
    return await botInitPromise;
  } finally {
    botInitPromise = null;
  }
}

export async function startTelegramBot(): Promise<TelegramBotStatus> {
  const token = getConfiguredBotToken();
  if (!token) {
    botRunning = false;
    botLastError = null;
    return getBotStatus();
  }

  if (botRunning && botInstance) {
    return getBotStatus();
  }

  try {
    const bot = await ensureBotInitialized(token);
    console.info(
      `Sound-Drop démarré (cookies: ${hasConfiguredYtDlpCookies() ? 'oui' : 'non'})`
    );
    const webAppUrl = resolveWebAppUrl(process.env);
    if (webAppUrl) {
      await bot.api
        .setChatMenuButton({
          menu_button: {
            type: 'web_app',
            text: '✨ Media Center',
            web_app: { url: webAppUrl },
          },
        })
        .catch(() => {});
    }

    const webhookBase = resolveWebhookBaseUrl(process.env);

    if (webhookBase) {
      const endpoint = `${webhookBase}/api/telegram/webhook`;
      const secret = deriveWebhookSecret(
        token,
        process.env.TELEGRAM_WEBHOOK_SECRET
      );
      await bot.api.setWebhook(endpoint, {
        secret_token: secret,
        allowed_updates: ['message', 'callback_query'],
      });
      botMode = 'webhook';
      botWebhookUrl = endpoint;
      botWebhookSecret = secret;
      botRunning = true;
      botStartedAt = new Date().toISOString();
      botLastError = null;
      return getBotStatus();
    }

    await bot.api.deleteWebhook({ drop_pending_updates: true }).catch(() => {});
    botMode = 'polling';
    botWebhookUrl = null;
    botWebhookSecret = null;
    botRunning = true;
    botStartedAt = new Date().toISOString();
    botLastError = null;

    void bot
      .start({
        drop_pending_updates: true,
        allowed_updates: ['message', 'callback_query'],
        onStart: () => {
          botRunning = true;
        },
      })
      .catch((err) => {
        botRunning = false;
        botLastError = sanitizeErrorForLogs(err, token);
      });

    return getBotStatus();
  } catch (err) {
    botRunning = false;
    botInstance = null;
    botLastError = sanitizeErrorForLogs(err, token);
    return getBotStatus();
  }
}

export async function stopTelegramBot(): Promise<TelegramBotStatus> {
  if (botInstance) {
    try {
      if (botMode === 'webhook') {
        await botInstance.api.deleteWebhook({ drop_pending_updates: false });
      } else {
        await botInstance.stop();
      }
    } catch {
      // Ignore stop error
    }
  }
  botInstance = null;
  botRunning = false;
  return getBotStatus();
}

export async function handleTelegramWebhook(
  req: Request,
  res: Response
): Promise<void> {
  const token = getConfiguredBotToken();
  if (!token) {
    res.status(503).json({ error: 'TELEGRAM_BOT_TOKEN non configuré.' });
    return;
  }

  const expectedSecret =
    botWebhookSecret ||
    deriveWebhookSecret(token, process.env.TELEGRAM_WEBHOOK_SECRET);
  const receivedSecret = req.header('X-Telegram-Bot-Api-Secret-Token');

  if (!isValidWebhookSecretHeader(receivedSecret, expectedSecret)) {
    res.status(401).json({ error: 'Secret webhook invalide.' });
    return;
  }

  const update = req.body;
  if (!update || typeof update !== 'object' || typeof update.update_id !== 'number') {
    res.status(400).json({ error: 'Charge utile Telegram invalide.' });
    return;
  }

  if (updateDeduplicator.hasSeenOrMark(update.update_id)) {
    res.status(200).json({ ok: true, deduplicated: true });
    return;
  }

  // Acknowledge Telegram immediately so Render does not trigger retries during ffmpeg work
  res.status(200).json({ ok: true });

  void (async () => {
    try {
      const bot = await ensureBotInitialized(token);
      if (!botRunning) {
        botMode = 'webhook';
        botRunning = true;
        botStartedAt = botStartedAt || new Date().toISOString();
      }
      await bot.handleUpdate(update);
    } catch (err) {
      botLastError = sanitizeErrorForLogs(err, token);
    }
  })();
}

export { formatDurationMs };
