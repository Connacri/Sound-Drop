import type { Request, Response } from 'express';
import { Bot, InputFile } from 'grammy';
import {
  formatBytes,
  formatDurationMs,
  isVideoPlatform,
  parseAndValidateMediaUrl,
} from '../src/lib/soundcloudUrl.ts';
import { addExtractionRecord } from './historyStore.ts';
import {
  MAX_TELEGRAM_PLAYLIST_TRACKS,
  resolveCanonicalMediaUrl,
  resolvePlaylistAnyPlatform,
} from './playlistService.ts';
import { formatTelegramCaption } from './soundcloudHydration.ts';
import { downloadTrackMp3AnyPlatform } from './trackService.ts';
import {
  formatVideoTelegramCaption,
  getVideoPlatformLabel,
} from './videoMeta.ts';
import { downloadVideoMedia } from './videoService.ts';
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

function sanitizeErrorForLogs(err: unknown, token?: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (token && token.length > 6) {
    return raw.split(token).join('[TOKEN_MASQUÉ]');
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
    '/help — Formats acceptés et limites',
  ].join('\n');
}

export function getHelpMessage(): string {
  return [
    'Aide SoundDrop Bot :',
    '',
    '• Audio : morceaux et playlists SoundCloud (/sets/) et Spotify (/track/, /playlist/, /album/).',
    '• Vidéo MP4 : YouTube, Facebook, TikTok, Instagram et tout site web contenant une vidéo publique.',
    '• Playlists : envoi séquentiel jusqu’à 20 morceaux MP3 par message.',
    '• Limite Telegram : chaque fichier envoyé dans le chat ne peut pas dépasser 50 Mo.',
  ].join('\n');
}

export function getBotStatus(): TelegramBotStatus {
  const configured = Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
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
        try {
          await ctx.editMessageText(unlockedText);
        } catch {
          await ctx.reply(unlockedText);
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

  bot.command('start', async (ctx) => {
    await ctx.reply(getWelcomeMessage());
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(getHelpMessage());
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
          ? 'Extraction de la vidéo web en cours...'
          : `Extraction de la vidéo ${validation.platform.toUpperCase()} en cours...`
        : validation.isPlaylist
          ? 'Analyse de la playlist en cours...'
          : validation.platform === 'spotify'
            ? 'Recherche et extraction du morceau Spotify en cours...'
            : 'Extraction du morceau en cours...'
    );

    const verifyBeforeDownload = async (): Promise<boolean> => {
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
      await ctx.api
        .editMessageText(ctx.chat.id, statusMsg.message_id, prompt.text, {
          reply_markup: prompt.reply_markup,
        })
        .catch(async () => {
          await ctx.reply(prompt.text, { reply_markup: prompt.reply_markup });
        });
      return false;
    };

    try {
      const canonical = await resolveCanonicalMediaUrl(validation.url);

      if (canonical.mediaCategory === 'video') {
        if (!(await verifyBeforeDownload())) return;
        await ctx.replyWithChatAction('upload_video');
        const vidResult = await downloadVideoMedia(canonical.url, {
          telegramTarget: true,
        });

        if (!vidResult.telegramSizeOk) {
          addExtractionRecord({
            source: 'telegram',
            status: 'error',
            url: canonical.url,
            title: vidResult.video.title,
            artist: vidResult.video.uploader,
            durationMs: vidResult.video.durationMs,
            sizeBytes: vidResult.sizeBytes,
            artworkUrl: vidResult.video.thumbnailUrl,
            errorMessage: `Vidéo trop volumineuse pour Telegram (${formatBytes(vidResult.sizeBytes)} > 49 Mo).`,
          });
          await ctx.api.editMessageText(
            ctx.chat.id,
            statusMsg.message_id,
            `Cette vidéo pèse ${formatBytes(vidResult.sizeBytes)}, ce qui dépasse la limite de 50 Mo imposée par Telegram. Téléchargez-la via l’interface web.`
          );
          return;
        }

        const caption = formatVideoTelegramCaption(vidResult.video);
        await ctx.replyWithVideo(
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

        botProcessedCount += 1;
        addExtractionRecord({
          source: 'telegram',
          status: 'success',
          url: vidResult.video.permalinkUrl || canonical.url,
          title: `${vidResult.video.title} (${getVideoPlatformLabel(vidResult.video.platform, vidResult.video.platformLabel)})`,
          artist: vidResult.video.uploader,
          durationMs: vidResult.video.durationMs,
          sizeBytes: vidResult.sizeBytes,
          artworkUrl: vidResult.video.thumbnailUrl,
          errorMessage: null,
        });

        await ctx.api
          .deleteMessage(ctx.chat.id, statusMsg.message_id)
          .catch(() => {});
        return;
      }

      if (canonical.isPlaylist) {
        if (!(await verifyBeforeDownload())) return;
        const playlist = await resolvePlaylistAnyPlatform(canonical.url);
        const downloadableTracks = playlist.tracks.filter((t) => t.downloadable);
        const skippedPre = playlist.tracks.filter((t) => !t.downloadable);

        if (downloadableTracks.length === 0) {
          await ctx.api.editMessageText(
            ctx.chat.id,
            statusMsg.message_id,
            `Aucun morceau téléchargeable trouvé dans « ${playlist.title} ».`
          );
          return;
        }

        const batch = downloadableTracks.slice(0, MAX_TELEGRAM_PLAYLIST_TRACKS);
        const truncatedCount = downloadableTracks.length - batch.length;

        const introParts = [
          `Playlist « ${playlist.title} » (${batch.length} morceau${batch.length > 1 ? 'x' : ''} à envoyer)`,
          'Téléchargement et envoi des MP3 en cours...',
        ];
        if (truncatedCount > 0) {
          introParts.push(
            `Note : limité aux ${MAX_TELEGRAM_PLAYLIST_TRACKS} premiers morceaux sur Telegram (${truncatedCount} restants téléchargeables en ZIP depuis l’interface web).`
          );
        }
        await ctx.api
          .editMessageText(ctx.chat.id, statusMsg.message_id, introParts.join('\n'))
          .catch(() => {});

        let sentCount = 0;
        const failedNotes: string[] = skippedPre.map(
          (t) => `${t.title} (${t.statusNote || 'indisponible'})`
        );

        for (const item of batch) {
          if (!(await verifyBeforeDownload())) {
            return;
          }
          try {
            await ctx.replyWithChatAction('upload_document');
            const result = await downloadTrackMp3AnyPlatform(item.permalinkUrl);
            if (!result.telegramSizeOk) {
              failedNotes.push(
                `${item.title} (${formatBytes(result.sizeBytes)} > 50 Mo)`
              );
              continue;
            }

            const caption = formatTelegramCaption(result.track);
            await ctx.replyWithAudio(new InputFile(result.buffer, result.filename), {
              title: result.track.title,
              performer: result.track.artist,
              duration: Math.max(1, Math.round(result.track.durationMs / 1000)),
              caption,
            });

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
            const reason = sanitizeErrorForLogs(trackErr, token);
            failedNotes.push(`${item.title} (${reason})`);
          }
        }

        const summaryLines = [
          `Playlist « ${playlist.title} » terminée : ${sentCount}/${batch.length} MP3 envoyés.`,
        ];
        if (truncatedCount > 0) {
          summaryLines.push(
            `${truncatedCount} morceau(x) supplémentaire(s) disponibles via le téléchargement ZIP sur le site.`
          );
        }
        if (failedNotes.length > 0) {
          const preview = failedNotes.slice(0, 5).join(' ; ');
          const extra =
            failedNotes.length > 5
              ? ` (+${failedNotes.length - 5} autre(s))`
              : '';
          summaryLines.push(`Ignorés : ${preview}${extra}`);
        }

        await ctx.api
          .editMessageText(
            ctx.chat.id,
            statusMsg.message_id,
            summaryLines.join('\n')
          )
          .catch(async () => {
            await ctx.reply(summaryLines.join('\n'));
          });
        return;
      }

      if (!(await verifyBeforeDownload())) return;
      await ctx.replyWithChatAction('upload_document');
      const result = await downloadTrackMp3AnyPlatform(canonical.url);

      if (!result.telegramSizeOk) {
        addExtractionRecord({
          source: 'telegram',
          status: 'error',
          url: canonical.url,
          title: result.track.title,
          artist: result.track.artist,
          durationMs: result.track.durationMs,
          sizeBytes: result.sizeBytes,
          artworkUrl: result.track.artworkUrl,
          errorMessage: `Fichier trop volumineux pour Telegram (${formatBytes(result.sizeBytes)} > 49 Mo).`,
        });
        await ctx.api.editMessageText(
          ctx.chat.id,
          statusMsg.message_id,
          `Ce morceau pèse ${formatBytes(result.sizeBytes)}, ce qui dépasse la limite d'envoi de 50 Mo imposée par Telegram.`
        );
        return;
      }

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
      const message = sanitizeErrorForLogs(err, token);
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
      await ctx.api
        .editMessageText(
          ctx.chat.id,
          statusMsg.message_id,
          `Impossible de traiter ce lien : ${message}`
        )
        .catch(async () => {
          await ctx.reply(`Impossible de traiter ce lien : ${message}`);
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
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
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
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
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
