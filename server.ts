import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAndValidateTrackUrl } from './src/lib/soundcloudUrl.ts';
import { addExtractionRecord, listExtractionRecords } from './server/historyStore.ts';
import { formatTelegramCaption } from './server/soundcloudHydration.ts';
import {
  downloadTrackMp3AnyPlatform,
  resolveTrackAnyPlatform,
} from './server/trackService.ts';
import {
  getBotStatus,
  getHelpMessage,
  getWelcomeMessage,
  handleTelegramWebhook,
  startTelegramBot,
  stopTelegramBot,
} from './server/telegramBot.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

function buildContentDisposition(filename: string, inline: boolean): string {
  const asciiFallback = filename
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '');
  const encoded = encodeURIComponent(filename);
  const type = inline ? 'inline' : 'attachment';
  return `${type}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/bot/status', (_req, res) => {
    res.json(getBotStatus());
  });

  app.post('/api/bot/toggle', async (req, res) => {
    const action = req.body?.action;
    if (action !== 'start' && action !== 'stop') {
      res.status(400).json({ error: 'Action invalide. Utilisez "start" ou "stop".' });
      return;
    }

    const current = getBotStatus();
    if (action === 'start' && !current.configured) {
      res.status(400).json({
        error:
          'Variable TELEGRAM_BOT_TOKEN absente côté serveur. Ajoutez votre token dans les Secrets avant de démarrer le bot.',
      });
      return;
    }

    const updated =
      action === 'start' ? await startTelegramBot() : await stopTelegramBot();
    res.json(updated);
  });

  app.get('/api/history', (_req, res) => {
    res.json({ items: listExtractionRecords() });
  });

  app.post('/api/soundcloud/resolve', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const validation = parseAndValidateTrackUrl(rawUrl);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      const track = await resolveTrackAnyPlatform(validation.url);
      res.json({
        track,
        telegramCaption: formatTelegramCaption(track),
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erreur lors de la résolution du morceau.';
      res.status(422).json({ error: message });
    }
  });

  app.get('/api/soundcloud/download', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const inline = req.query.inline === '1';

    const validation = parseAndValidateTrackUrl(rawUrl);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      const result = await downloadTrackMp3AnyPlatform(validation.url);

      if (!inline) {
        addExtractionRecord({
          source: 'web',
          status: 'success',
          url: result.track.permalinkUrl || validation.url,
          title: result.track.title,
          artist: result.track.artist,
          durationMs: result.track.durationMs,
          sizeBytes: result.sizeBytes,
          artworkUrl: result.track.artworkUrl,
          errorMessage: null,
        });
      }

      res.setHeader('Content-Type', result.mimeType);
      res.setHeader('Content-Length', String(result.sizeBytes));
      res.setHeader(
        'Content-Disposition',
        buildContentDisposition(result.filename, inline)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(result.buffer);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erreur lors du téléchargement du morceau.';

      if (!inline) {
        addExtractionRecord({
          source: 'web',
          status: 'error',
          url: validation.url,
          title: 'Échec d’extraction',
          artist: validation.platform === 'spotify' ? 'Spotify' : 'SoundCloud',
          durationMs: 0,
          sizeBytes: null,
          artworkUrl: null,
          errorMessage: message,
        });
      }

      res.status(422).json({ error: message });
    }
  });

  app.post('/api/simulator/message', async (req, res) => {
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) {
      res.status(400).json({ error: 'Veuillez saisir une commande ou un lien.' });
      return;
    }

    if (rawText === '/start') {
      res.json({
        kind: 'text',
        replyText: getWelcomeMessage(),
      });
      return;
    }

    if (rawText === '/help') {
      res.json({
        kind: 'text',
        replyText: getHelpMessage(),
      });
      return;
    }

    if (rawText.startsWith('/')) {
      res.json({
        kind: 'text',
        replyText:
          'Commande inconnue. Envoyez un lien SoundCloud/Spotify ou tapez /help.',
      });
      return;
    }

    const validation = parseAndValidateTrackUrl(rawText);
    if (!validation.valid) {
      res.json({
        kind: 'error',
        replyText: validation.error,
      });
      return;
    }

    try {
      const track = await resolveTrackAnyPlatform(validation.url);
      addExtractionRecord({
        source: 'simulateur',
        status: 'success',
        url: track.permalinkUrl || validation.url,
        title: track.title,
        artist: track.artist,
        durationMs: track.durationMs,
        sizeBytes: null,
        artworkUrl: track.artworkUrl,
        errorMessage: null,
      });

      res.json({
        kind: 'audio',
        replyText: formatTelegramCaption(track),
        track,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Impossible de résoudre ce lien.';

      addExtractionRecord({
        source: 'simulateur',
        status: 'error',
        url: validation.url,
        title: 'Échec dans le simulateur',
        artist: validation.platform === 'spotify' ? 'Spotify' : 'SoundCloud',
        durationMs: 0,
        sizeBytes: null,
        artworkUrl: null,
        errorMessage: message,
      });

      res.json({
        kind: 'error',
        replyText: `Impossible de télécharger ce morceau : ${message}`,
      });
    }
  });

  app.post('/api/telegram/webhook', (req, res) => {
    void handleTelegramWebhook(req, res);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  return app;
}

const app = await createApp();
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`SoundDrop Bot server listening on http://0.0.0.0:${PORT}`);
  if (process.env.TELEGRAM_BOT_TOKEN?.trim()) {
    void startTelegramBot().then((status) => {
      if (status.running) {
        console.log(`Telegram bot started as @${status.username}`);
      } else if (status.lastError) {
        console.error(`Telegram bot failed to start: ${status.lastError}`);
      }
    });
  }
});

async function shutdown() {
  await stopTelegramBot();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
