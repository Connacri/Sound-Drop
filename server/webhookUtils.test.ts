import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveWebhookSecret,
  isValidWebhookSecretHeader,
  resolveWebAppUrl,
  resolveWebhookBaseUrl,
  UpdateDeduplicator,
} from './webhookUtils.ts';

test('resolveWebhookBaseUrl prefers explicit HTTPS TELEGRAM_WEBHOOK_URL then RENDER_EXTERNAL_URL', () => {
  assert.equal(
    resolveWebhookBaseUrl({
      TELEGRAM_WEBHOOK_URL: 'https://bot.example.com/',
      RENDER_EXTERNAL_URL: 'https://sounddrop.onrender.com',
    }),
    'https://bot.example.com'
  );

  assert.equal(
    resolveWebhookBaseUrl({
      RENDER_EXTERNAL_URL: 'https://sounddrop.onrender.com/',
    }),
    'https://sounddrop.onrender.com'
  );

  assert.equal(
    resolveWebhookBaseUrl({
      RENDER_EXTERNAL_URL: 'http://localhost:3000',
    }),
    null
  );

  assert.equal(
    resolveWebhookBaseUrl({
      RENDER_EXTERNAL_URL: 'https://sounddrop.onrender.com',
      TELEGRAM_MODE: 'polling',
    }),
    null
  );
});

test('resolveWebAppUrl selects first valid HTTPS URL across TELEGRAM_WEBAPP_URL, TELEGRAM_WEBHOOK_URL, and RENDER_EXTERNAL_URL', () => {
  assert.equal(
    resolveWebAppUrl({
      TELEGRAM_WEBAPP_URL: 'https://miniapp.example.com/',
      TELEGRAM_WEBHOOK_URL: 'https://bot.example.com',
      RENDER_EXTERNAL_URL: 'https://sounddrop.onrender.com',
    }),
    'https://miniapp.example.com'
  );

  assert.equal(
    resolveWebAppUrl({
      TELEGRAM_WEBAPP_URL: 'http://localhost:3000',
      TELEGRAM_WEBHOOK_URL: 'https://bot.example.com/app/',
    }),
    'https://bot.example.com/app'
  );

  assert.equal(
    resolveWebAppUrl({
      RENDER_EXTERNAL_URL: 'https://sounddrop.onrender.com/?foo=bar#hash',
    }),
    'https://sounddrop.onrender.com'
  );

  assert.equal(
    resolveWebAppUrl({
      TELEGRAM_WEBAPP_URL: 'http://127.0.0.1:3000',
    }),
    null
  );
});

test('deriveWebhookSecret and isValidWebhookSecretHeader validate securely', () => {
  const derived = deriveWebhookSecret('12345:test-token');
  assert.equal(derived.length, 64);
  assert.equal(derived, deriveWebhookSecret('12345:test-token'));
  assert.equal(isValidWebhookSecretHeader(derived, derived), true);
  assert.equal(isValidWebhookSecretHeader('wrong-secret', derived), false);
  assert.equal(isValidWebhookSecretHeader(undefined, derived), false);

  const custom = deriveWebhookSecret('12345:test-token', 'my-custom-render-secret');
  assert.equal(custom, 'my-custom-render-secret');

  const renderBase64 = deriveWebhookSecret('12345:test-token', 'abc+def/ghi==');
  assert.match(renderBase64, /^[A-Za-z0-9_-]{8,256}$/);
  assert.equal(renderBase64, deriveWebhookSecret('12345:test-token', 'abc+def/ghi=='));
});

test('UpdateDeduplicator prevents duplicate Telegram update processing and bounds memory', () => {
  const dedup = new UpdateDeduplicator(2);
  assert.equal(dedup.hasSeenOrMark(101), false);
  assert.equal(dedup.hasSeenOrMark(101), true);
  assert.equal(dedup.hasSeenOrMark(102), false);
  assert.equal(dedup.hasSeenOrMark(103), false);
  // 101 was evicted when 103 was added with maxSize 2
  assert.equal(dedup.hasSeenOrMark(101), false);
});
