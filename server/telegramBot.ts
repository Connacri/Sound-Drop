import { Bot, InputFile } from 'grammy';
import {
  formatBytes,
  formatDurationMs,
  parseAndValidateSoundCloudUrl,
} from '../src/lib/soundcloudUrl.ts';
import { addExtractionRecord } from './historyStore.ts';
import { downloadSoundCloudMp3 } from './soundcloud.ts';
import { formatTelegramCaption } from './soundcloudHydration.ts';

export interface TelegramBotStatus {
  configured: boolean;
  running: boolean;
  username: string | null;
  firstName: string | null;
  startedAt: string | null;
  lastError: string | null;
  processedCount: number;
}

let botInstance: Bot | null = null;
let botRunning = false;
let botUsername: string | null = null;
let botFirstName: string | null = null;
let botStartedAt: string | null = null;
let botLastError: string | null = null;
let botProcessedCount = 0;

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
    'Envoyez simplement un lien SoundCloud (soundcloud.com/... ou on.soundcloud.com/...) et je vous renverrai le morceau en fichier MP3 avec sa pochette et ses métadonnées.',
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
    '• Formats acceptés : liens directs vers un morceau public (soundcloud.com/artiste/titre, m.soundcloud.com/..., on.soundcloud.com/...).',
    '• Limite Telegram : les fichiers audio envoyés dans le chat ne peuvent pas dépasser 50 Mo.',
    '• Playlists (/sets/) : envoyez le lien d’un morceau individuel.',
  ].join('\n');
}

export function getBotStatus(): TelegramBotStatus {
  const configured = Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
  return {
    configured,
    running: botRunning,
    username: botUsername,
    firstName: botFirstName,
    startedAt: botStartedAt,
    lastError: botLastError,
    processedCount: botProcessedCount,
  };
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
    const bot = new Bot(token);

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
          'Commande inconnue. Envoyez un lien soundcloud.com ou tapez /help.'
        );
        return;
      }

      const validation = parseAndValidateSoundCloudUrl(text);
      if (!validation.valid) {
        await ctx.reply(validation.error);
        return;
      }

      const statusMsg = await ctx.reply(
        'Extraction du morceau SoundCloud en cours...'
      );

      try {
        await ctx.replyWithChatAction('upload_document');
        const result = await downloadSoundCloudMp3(validation.url);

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

    const me = await bot.api.getMe();
    botUsername = me.username ?? null;
    botFirstName = me.first_name ?? null;

    botInstance = bot;
    botRunning = true;
    botStartedAt = new Date().toISOString();
    botLastError = null;

    // Start long-polling in the background without awaiting termination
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
      await botInstance.stop();
    } catch {
      // Ignore stop error
    }
  }
  botInstance = null;
  botRunning = false;
  return getBotStatus();
}

export { formatDurationMs };
