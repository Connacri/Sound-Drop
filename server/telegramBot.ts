import type { Request, Response } from 'express';
import { Bot, InputFile } from 'grammy';
import {
  formatBytes,
  formatDurationMs,
  parseAndValidateTrackUrl,
} from '../src/lib/soundcloudUrl.ts';
import { addExtractionRecord } from './historyStore.ts';
import { formatTelegramCaption } from './soundcloudHydration.ts';
import { downloadTrackMp3AnyPlatform } from './trackService.ts';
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
    'Envoyez simplement un lien SoundCloud ou Spotify (soundcloud.com/..., on.soundcloud.com/... ou open.spotify.com/track/...) et je vous renverrai le morceau en fichier MP3 avec sa pochette et ses métadonnées.',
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
    '• Liens SoundCloud acceptés : soundcloud.com/artiste/titre, m.soundcloud.com/..., on.soundcloud.com/...',
    '• Liens Spotify acceptés : open.spotify.com/track/... et spotify.link/... (résolution audio via SoundCloud).',
    '• Limite Telegram : les fichiers audio envoyés dans le chat ne peuvent pas dépasser 50 Mo.',
    '• Playlists et albums : envoyez le lien d’un morceau individuel.',
  ].join('\n');
}

export function getBotStatus(): TelegramBotStatus {
  const configured = Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
  const webhookBase = resolveWebhookBaseUrl(process.env);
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
  };
}

function registerHandlers(bot: Bot, token: string): void {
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

    const validation = parseAndValidateTrackUrl(text);
    if (!validation.valid) {
      await ctx.reply(validation.error);
      return;
    }

    const statusMsg = await ctx.reply(
      validation.platform === 'spotify'
        ? 'Recherche et extraction du morceau Spotify en cours...'
        : 'Extraction du morceau SoundCloud en cours...'
    );

    try {
      await ctx.replyWithChatAction('upload_document');
      const result = await downloadTrackMp3AnyPlatform(validation.url);

      if (!result.telegramSizeOk) {
        addExtractionRecord({
          source: 'telegram',
          status: 'error',
          url: validation.url,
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
        url: result.track.permalinkUrl || validation.url,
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
        artist: 'SoundCloud',
        durationMs: 0,
        sizeBytes: null,
        artworkUrl: null,
        errorMessage: message,
      });
      await ctx.api
        .editMessageText(
          ctx.chat.id,
          statusMsg.message_id,
          `Impossible de télécharger ce morceau : ${message}`
        )
        .catch(async () => {
          await ctx.reply(`Impossible de télécharger ce morceau : ${message}`);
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
        allowed_updates: ['message'],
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
