import { ZipArchive, type ArchiverError } from 'archiver';
import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isVideoPlatform,
  parseAndValidateMediaUrl,
  parseAndValidateTrackUrl,
  sanitizeArchiveName,
  sanitizeZipEntryFilename,
} from './src/lib/soundcloudUrl.ts';
import { addExtractionRecord, listExtractionRecords } from './server/historyStore.ts';
import { isAllowedCorsOrigin } from './server/cors.ts';
import {
  resolvePlaylistAnyPlatform,
} from './server/playlistService.ts';
import { formatTelegramCaption } from './server/soundcloudHydration.ts';
import {
  downloadTrackMp3AnyPlatform,
  resolveMediaAnyPlatform,
} from './server/trackService.ts';
import {
  DownloadFailure,
  formatVideoTelegramCaption,
  getVideoPlatformLabel,
} from './server/videoMeta.ts';
import { resolveTikTokSeriesForUrl } from './server/tiktokSeriesService.ts';
import { downloadVideoMedia } from './server/videoService.ts';
import {
  getBotStatus,
  getConfiguredBotToken,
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
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', (req, res, next) => {
    const origin =
      typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (isAllowedCorsOrigin(origin, process.env.CORS_ALLOWED_ORIGINS)) {
      res.setHeader('Access-Control-Allow-Origin', origin!);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.setHeader('Access-Control-Max-Age', '86400');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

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
          'Variable TELEGRAM_BOT_TOKEN (ou TG_BOT_TOKEN) absente côté serveur. Ajoutez votre token dans les Secrets avant de démarrer le bot.',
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
    const validation = parseAndValidateMediaUrl(rawUrl);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      const resolved = await resolveMediaAnyPlatform(validation.url);
      if (resolved.kind === 'video') {
        res.json({
          kind: 'video',
          video: resolved.video,
          telegramCaption: formatVideoTelegramCaption(resolved.video),
        });
        return;
      }

      if (resolved.kind === 'playlist') {
        res.json({
          kind: 'playlist',
          playlist: resolved.playlist,
        });
        return;
      }

      res.json({
        kind: 'track',
        track: resolved.track,
        telegramCaption: formatTelegramCaption(resolved.track),
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erreur lors de la résolution du lien.';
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

  app.get('/api/video/download', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const inline = req.query.inline === '1';
    const audioOnly = req.query.audio === '1';

    const validation = parseAndValidateMediaUrl(rawUrl);
    if (!validation.valid || validation.mediaCategory !== 'video') {
      res.status(400).json({
        error: validation.valid
          ? 'Ce lien ne correspond pas à une vidéo prise en charge.'
          : validation.error,
      });
      return;
    }

    try {
      const result = await downloadVideoMedia(validation.url, { audioOnly });

      if (!inline) {
        addExtractionRecord({
          source: 'web',
          status: 'success',
          url: result.video.permalinkUrl || validation.url,
          title: `${result.video.title} (${getVideoPlatformLabel(result.video.platform, result.video.platformLabel)})`,
          artist: result.video.uploader,
          durationMs: result.video.durationMs,
          sizeBytes: result.sizeBytes,
          artworkUrl: result.video.thumbnailUrl,
          errorMessage: null,
        });
      }

      res.setHeader('Content-Type', result.mimeType);
      res.setHeader(
        'Content-Disposition',
        buildContentDisposition(result.filename, inline)
      );
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');

      const rangeHeader = req.headers.range;
      if (inline && rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [startRaw, endRaw] = rangeHeader.replace('bytes=', '').split('-');
        const start = startRaw ? Number.parseInt(startRaw, 10) : 0;
        const end = endRaw
          ? Math.min(Number.parseInt(endRaw, 10), result.sizeBytes - 1)
          : result.sizeBytes - 1;

        if (
          Number.isInteger(start) &&
          Number.isInteger(end) &&
          start >= 0 &&
          start <= end &&
          end < result.sizeBytes
        ) {
          const chunk = result.buffer.subarray(start, end + 1);
          res.status(206);
          res.setHeader(
            'Content-Range',
            `bytes ${start}-${end}/${result.sizeBytes}`
          );
          res.setHeader('Content-Length', String(chunk.byteLength));
          res.send(chunk);
          return;
        }
      }

      res.setHeader('Content-Length', String(result.sizeBytes));
      res.send(result.buffer);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erreur lors du téléchargement de la vidéo.';

      if (!inline) {
        addExtractionRecord({
          source: 'web',
          status: 'error',
          url: validation.url,
          title: 'Échec vidéo',
          artist: validation.platform.toUpperCase(),
          durationMs: 0,
          sizeBytes: null,
          artworkUrl: null,
          errorMessage: message,
        });
      }

      res.status(422).json({ error: message });
    }
  });

  app.get('/api/playlist/download', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const rawOffset = Number(req.query.offset);
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const rawLimit = Number(req.query.limit);
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0
        ? rawLimit
        : Number.POSITIVE_INFINITY;

    const validation = parseAndValidateMediaUrl(rawUrl);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    try {
      const playlist = await resolvePlaylistAnyPlatform(validation.url);
      const downloadable = playlist.tracks.filter((t) => t.downloadable);
      const batch = Number.isFinite(limit)
        ? downloadable.slice(offset, offset + limit)
        : downloadable.slice(offset);

      if (batch.length === 0) {
        res.status(422).json({
          error: 'Aucun morceau téléchargeable dans cette playlist.',
        });
        return;
      }

      const usedNames = new Set<string>();
      const skippedNotes: string[] = playlist.tracks
        .filter((t) => !t.downloadable)
        .map((t) => `${t.index}. ${t.artist} - ${t.title} : ${t.statusNote || 'indisponible'}`);

      let archive: ZipArchive | null = null;
      let totalZipBytes = 0;
      let addedCount = 0;

      for (const item of batch) {
        if (clientClosed) break;

        try {
          const result = await downloadTrackMp3AnyPlatform(item.permalinkUrl);
          if (clientClosed) break;

          if (!archive) {
            const archiveName = sanitizeArchiveName(playlist.title);
            res.setHeader('Content-Type', 'application/zip');
            res.setHeader(
              'Content-Disposition',
              buildContentDisposition(archiveName, false)
            );
            res.setHeader('Cache-Control', 'no-store');

            archive = new ZipArchive({ store: true });
            archive.on('error', (archiveErr: ArchiverError) => {
              console.error('Archive stream error:', archiveErr);
              if (!res.headersSent) {
                res.status(500).json({ error: 'Erreur lors de la création du ZIP.' });
              } else {
                res.end();
              }
            });
            archive.pipe(res);
          }

          const entryName = sanitizeZipEntryFilename(
            result.track.artist,
            result.track.title,
            usedNames,
            item.index
          );
          archive.append(result.buffer, { name: entryName });
          totalZipBytes += result.sizeBytes;
          addedCount += 1;
        } catch (trackErr) {
          const reason =
            trackErr instanceof Error ? trackErr.message : 'Erreur inconnue';
          skippedNotes.push(`${item.index}. ${item.artist} - ${item.title} : ${reason}`);
        }
      }

      if (!archive || addedCount === 0) {
        if (!res.headersSent) {
          res.status(422).json({
            error:
              'Aucun morceau de cette playlist n’a pu être extrait en MP3 (pistes protégées par DRM ou indisponibles).',
          });
        }
        return;
      }

      const remainingCount = Math.max(0, downloadable.length - (offset + batch.length));
      if (skippedNotes.length > 0 || remainingCount > 0) {
        const lines = [
          `Playlist : ${playlist.title} (${playlist.artist})`,
          `Morceaux extraits dans ce ZIP : ${addedCount}/${batch.length}`,
        ];
        if (remainingCount > 0) {
          lines.push(
            `Morceaux suivants non inclus dans cette tranche : ${remainingCount} (utilisez offset=${offset + batch.length}).`
          );
        }
        if (skippedNotes.length > 0) {
          lines.push('', 'Morceaux ignorés :', ...skippedNotes);
        }
        archive.append(Buffer.from(lines.join('\n'), 'utf8'), {
          name: '_RESUME_PLAYLIST.txt',
        });
      }

      await archive.finalize();

      addExtractionRecord({
        source: 'web',
        status: 'success',
        url: playlist.permalinkUrl,
        title: `Playlist : ${playlist.title} (${addedCount} MP3)`,
        artist: playlist.artist,
        durationMs: 0,
        sizeBytes: totalZipBytes,
        artworkUrl: playlist.artworkUrl,
        errorMessage: null,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erreur lors du téléchargement de la playlist.';
      if (!res.headersSent) {
        res.status(422).json({ error: message });
      } else {
        res.end();
      }
    }
  });

  const handleVideoSeriesZipDownload = async (
    req: express.Request,
    res: express.Response,
    params: {
      rawUrl: string;
      format: 'mp4' | 'mp3';
      indices?: number[];
      offset: number;
      limit: number;
    }
  ) => {
    const validation = parseAndValidateMediaUrl(params.rawUrl);
    if (!validation.valid || validation.platform !== 'tiktok') {
      res.status(400).json({
        error: validation.valid
          ? 'Le téléchargement de série ZIP est réservé aux séries et playlists TikTok.'
          : validation.error,
      });
      return;
    }

    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
    });

    try {
      const seriesResult = await resolveTikTokSeriesForUrl(validation.url);
      const series = seriesResult.series;
      if (!series || series.episodes.length === 0) {
        res.status(422).json({
          error:
            seriesResult.restrictedDramaError ||
            'Aucune série TikTok multi-épisodes n’a été détectée pour ce lien.',
        });
        return;
      }

      const selectedSet =
        params.indices && params.indices.length > 0
          ? new Set(params.indices.filter((n) => Number.isInteger(n) && n > 0))
          : null;

      const targetEpisodes = selectedSet
        ? series.episodes.filter((ep) => selectedSet.has(ep.index))
        : series.episodes;

      const batch = Number.isFinite(params.limit)
        ? targetEpisodes.slice(params.offset, params.offset + params.limit)
        : targetEpisodes.slice(params.offset);

      if (batch.length === 0) {
        res.status(422).json({
          error: 'Aucun épisode valide sélectionné pour cette série.',
        });
        return;
      }

      const audioOnly = params.format === 'mp3';
      const usedNames = new Set<string>();
      const failedNotes: string[] = [];
      let firstProtectedMessage: string | null = null;

      let archive: ZipArchive | null = null;
      let totalZipBytes = 0;
      let addedCount = 0;

      for (const ep of batch) {
        if (clientClosed) break;

        try {
          const result = await downloadVideoMedia(ep.permalinkUrl, {
            audioOnly,
          });
          if (clientClosed) break;

          if (!archive) {
            const archiveName = sanitizeArchiveName(
              `${series.title}_${params.format.toUpperCase()}`
            );
            res.setHeader('Content-Type', 'application/zip');
            res.setHeader(
              'Content-Disposition',
              buildContentDisposition(archiveName, false)
            );
            res.setHeader('Cache-Control', 'no-store');

            archive = new ZipArchive({ store: true });
            archive.on('error', (archiveErr: ArchiverError) => {
              console.error('Series archive stream error:', archiveErr);
              if (!res.headersSent) {
                res.status(500).json({ error: 'Erreur lors de la création du ZIP.' });
              } else {
                res.end();
              }
            });
            archive.pipe(res);
          }

          const entryExt: 'mp3' | 'mp4' | 'webm' = audioOnly
            ? 'mp3'
            : result.mimeType === 'video/webm'
              ? 'webm'
              : 'mp4';

          const entryName = sanitizeZipEntryFilename(
            series.creator,
            ep.title,
            usedNames,
            ep.episodeNumber ?? ep.index,
            entryExt
          );
          archive.append(result.buffer, { name: entryName });
          totalZipBytes += result.sizeBytes;
          addedCount += 1;
        } catch (epErr) {
          if (
            !firstProtectedMessage &&
            epErr instanceof DownloadFailure &&
            epErr.code === 'protected'
          ) {
            firstProtectedMessage = epErr.userMessage;
          }
          const reason =
            epErr instanceof Error ? epErr.message : 'Erreur inconnue';
          failedNotes.push(
            `${ep.index}. ${ep.title} : ${reason}`
          );
        }
      }

      if (!archive || addedCount === 0) {
        if (!res.headersSent) {
          const detail = failedNotes[0] ? ` (${failedNotes[0]})` : '';
          res.status(422).json({
            error:
              firstProtectedMessage ||
              `Aucun épisode sélectionné n’a pu être téléchargé${detail}.`,
          });
        }
        return;
      }

      const remainingCount = Math.max(
        0,
        targetEpisodes.length - (params.offset + batch.length)
      );
      if (failedNotes.length > 0 || remainingCount > 0) {
        const lines = [
          `Série : ${series.title} (${series.creator})`,
          `Format : ${params.format.toUpperCase()}`,
          `Épisodes inclus dans ce ZIP : ${addedCount}/${batch.length}`,
        ];
        if (remainingCount > 0) {
          lines.push(
            `Épisodes suivants non inclus dans ce lot : ${remainingCount} (offset=${params.offset + batch.length}).`
          );
        }
        if (failedNotes.length > 0) {
          lines.push('', 'Épisodes ignorés ou protégés :', ...failedNotes);
        }
        archive.append(Buffer.from(lines.join('\n'), 'utf8'), {
          name: '_RESUME_SERIE.txt',
        });
      }

      await archive.finalize();

      addExtractionRecord({
        source: 'web',
        status: 'success',
        url: series.seriesUrl || validation.url,
        title: `Série : ${series.title} (${addedCount} ${params.format.toUpperCase()})`,
        artist: series.creator,
        durationMs: 0,
        sizeBytes: totalZipBytes,
        artworkUrl: series.coverUrl,
        errorMessage: null,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erreur lors du téléchargement de la série.';
      if (!res.headersSent) {
        res.status(422).json({ error: message });
      } else {
        res.end();
      }
    }
  };

  app.get('/api/video/series/download', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const format = req.query.format === 'mp3' ? 'mp3' : 'mp4';
    const rawOffset = Number(req.query.offset);
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const rawLimit = Number(req.query.limit);
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0
        ? rawLimit
        : Number.POSITIVE_INFINITY;
    const rawIndices =
      typeof req.query.indices === 'string' && req.query.indices.trim()
        ? req.query.indices
            .split(',')
            .map((part) => Number.parseInt(part.trim(), 10))
            .filter((n) => Number.isInteger(n) && n > 0)
        : undefined;

    await handleVideoSeriesZipDownload(req, res, {
      rawUrl,
      format,
      indices: rawIndices,
      offset,
      limit,
    });
  });

  app.post('/api/video/series/download', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const format = req.body?.format === 'mp3' ? 'mp3' : 'mp4';
    const rawOffset = Number(req.body?.offset);
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const rawLimit = Number(req.body?.limit);
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0
        ? rawLimit
        : Number.POSITIVE_INFINITY;
    const rawIndices = Array.isArray(req.body?.indices)
      ? (req.body.indices as unknown[])
          .map((item) => Number(item))
          .filter((n) => Number.isInteger(n) && n > 0)
      : undefined;

    await handleVideoSeriesZipDownload(req, res, {
      rawUrl,
      format,
      indices: rawIndices,
      offset,
      limit,
    });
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

    const validation = parseAndValidateMediaUrl(rawText);
    if (!validation.valid) {
      res.json({
        kind: 'error',
        replyText: validation.error,
      });
      return;
    }

    try {
      const resolved = await resolveMediaAnyPlatform(validation.url);

      if (resolved.kind === 'video') {
        const video = resolved.video;
        addExtractionRecord({
          source: 'simulateur',
          status: 'success',
          url: video.permalinkUrl || validation.url,
          title: `${video.title} (${getVideoPlatformLabel(video.platform, video.platformLabel)})`,
          artist: video.uploader,
          durationMs: video.durationMs,
          sizeBytes: video.filesizeApproxBytes,
          artworkUrl: video.thumbnailUrl,
          errorMessage: null,
        });

        const baseCaption = formatVideoTelegramCaption(video);
        const captionParts = [
          video.series
            ? `📚 Série détectée : « ${video.series.title} » (${video.series.totalEpisodes} épisodes)`
            : null,
          video.streamUnavailableReason
            ? `⚠️ ${video.streamUnavailableReason}`
            : null,
          baseCaption,
        ].filter(Boolean);

        res.json({
          kind: 'video',
          replyText: captionParts.join('\n\n'),
          video,
        });
        return;
      }

      if (resolved.kind === 'playlist') {
        const pl = resolved.playlist;
        const downloadableCount = pl.tracks.filter((t) => t.downloadable).length;

        addExtractionRecord({
          source: 'simulateur',
          status: 'success',
          url: pl.permalinkUrl || validation.url,
          title: `Playlist : ${pl.title} (${downloadableCount} titres)`,
          artist: pl.artist,
          durationMs: 0,
          sizeBytes: null,
          artworkUrl: pl.artworkUrl,
          errorMessage: null,
        });

        res.json({
          kind: 'playlist',
          replyText: `Playlist « ${pl.title} » (${downloadableCount} morceau${downloadableCount > 1 ? 'x' : ''} téléchargeables).`,
          playlist: pl,
        });
        return;
      }

      const track = resolved.track;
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

      res.json({
        kind: 'error',
        replyText:
          err instanceof DownloadFailure
            ? err.userMessage
            : `Impossible de traiter ce lien : ${message}`,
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
  if (getConfiguredBotToken()) {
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
