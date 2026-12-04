import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTikTokSeriesFromItems,
  extractTikTokSeriesHintsFromHtml,
  itemHasPlayableWebVideo,
} from './tiktokSeriesService.ts';

test('extractTikTokSeriesHintsFromHtml detects playlistId from a single TikTok video page', () => {
  const payload = {
    __DEFAULT_SCOPE__: {
      'webapp.video-detail': {
        statusCode: 0,
        itemInfo: {
          itemStruct: {
            id: '6965506622420471045',
            playlistId: '6953995001084922630',
            author: { uniqueId: 'gordonramsayofficial' },
          },
        },
      },
    },
  };
  const html = `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(
    payload
  )}</script></html>`;

  const hints = extractTikTokSeriesHintsFromHtml(
    html,
    'https://www.tiktok.com/@gordonramsayofficial/video/6965506622420471045'
  );
  assert.equal(hints.videoId, '6965506622420471045');
  assert.equal(hints.playlistId, '6953995001084922630');
  assert.equal(hints.dramaId, null);
  assert.equal(hints.creatorHandle, 'gordonramsayofficial');
});

test('extractTikTokSeriesHintsFromHtml detects dramaInfo and statusCode 203009', () => {
  const dramaPayload = {
    __DEFAULT_SCOPE__: {
      'webapp.video-detail': {
        statusCode: 0,
        itemInfo: {
          itemStruct: {
            id: '7711568983786278164',
            author: { uniqueId: 'dreamwisp_jp' },
            dramaInfo: {
              dramaID: '7711549754160845825',
              dramaName: "Old Man's Monster Bodyguards",
              DramaVideoData: { EpisodeNumber: 4 },
            },
          },
        },
      },
    },
  };
  const htmlDrama = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify(
    dramaPayload
  )}</script>`;
  const hintsDrama = extractTikTokSeriesHintsFromHtml(
    htmlDrama,
    'https://www.tiktok.com/@dreamwisp_jp/video/7711568983786278164'
  );
  assert.equal(hintsDrama.dramaId, '7711549754160845825');
  assert.equal(hintsDrama.episodeNumber, 4);

  const restrictedPayload = {
    __DEFAULT_SCOPE__: {
      'webapp.video-detail': {
        statusCode: 203009,
        statusMsg: 'short drama unsupported type',
      },
    },
  };
  const htmlRestricted = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify(
    restrictedPayload
  )}</script>`;
  const hintsRestricted = extractTikTokSeriesHintsFromHtml(
    htmlRestricted,
    'https://www.tiktok.com/@dreamwisp_jp/video/7714573320204651794'
  );
  assert.equal(hintsRestricted.statusCode, 203009);
  assert.equal(hintsRestricted.creatorHandle, 'dreamwisp_jp');
  assert.equal(hintsRestricted.videoId, '7714573320204651794');
});

test('buildTikTokSeriesFromItems deduplicates episodes, marks current episode, and filters thumbnails', () => {
  const series = buildTikTokSeriesFromItems({
    id: '6953995001084922630',
    title: 'Recipes',
    creator: 'Gordon Ramsay',
    creatorHandle: 'gordonramsayofficial',
    seriesUrl: 'https://www.tiktok.com/@gordonramsayofficial/playlist/Recipes-6953995001084922630',
    coverUrl: null,
    kind: 'tiktok_playlist',
    currentVideoId: '222222',
    totalEpisodesHint: 2,
    items: [
      {
        id: '111111',
        desc: 'Episode 1',
        author: { uniqueId: 'gordonramsayofficial' },
        video: {
          duration: 30,
          cover: 'https://p16-common-sign.tiktokcdn-eu.com/ep1.jpg',
        },
      },
      {
        id: '222222',
        desc: 'Episode 2',
        author: { uniqueId: 'gordonramsayofficial' },
        video: {
          duration: 45,
          cover: 'http://127.0.0.1/bad.jpg',
        },
      },
      {
        id: '222222',
        desc: 'Duplicate Episode 2',
      },
    ],
  });

  assert.equal(series.episodes.length, 2);
  assert.equal(series.currentEpisodeIndex, 2);
  assert.equal(series.episodes[0].isCurrentEpisode, false);
  assert.equal(
    series.episodes[0].thumbnailUrl,
    'https://p16-common-sign.tiktokcdn-eu.com/ep1.jpg'
  );
  assert.equal(series.episodes[1].isCurrentEpisode, true);
  assert.equal(series.episodes[1].thumbnailUrl, null);
});

test('itemHasPlayableWebVideo and buildTikTokSeriesFromItems detect web-restricted Short Dramas', () => {
  assert.equal(
    itemHasPlayableWebVideo({ video: { playAddr: '' } }),
    false
  );
  assert.equal(
    itemHasPlayableWebVideo({
      video: { playAddr: 'https://v16-webapp-prime.tiktok.com/video/tos/123/' },
    }),
    true
  );

  const dramaSeries = buildTikTokSeriesFromItems({
    id: '7714601124757787669',
    title: 'Short Drama Test',
    creator: 'stardustdrama_eg',
    creatorHandle: 'stardustdrama_eg',
    seriesUrl: 'https://www.tiktok.com/shortdrama/episode/7714601124757787669/1',
    coverUrl: null,
    kind: 'tiktok_drama',
    currentVideoId: '7714862013637217542',
    totalEpisodesHint: 41,
    items: [
      {
        id: '7714862013637217542',
        author: { uniqueId: 'stardustdrama_eg' },
        video: { duration: 138, playAddr: '' },
        dramaInfo: { DramaVideoData: { EpisodeNumber: 1, IsPreview: true } },
      },
    ],
  });

  assert.equal(dramaSeries.webStreamRestricted, true);
  assert.equal(dramaSeries.totalEpisodes, 41);
  assert.equal(dramaSeries.episodes[0].isPreviewOnly, true);
});
