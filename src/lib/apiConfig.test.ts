import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildApiUrl,
  DEFAULT_RENDER_API_URL,
  isStaticPagesHost,
  normalizeApiBaseUrl,
  normalizeViteBasePath,
  resolveApiBaseUrl,
} from './apiConfig.ts';

test('normalizeViteBasePath normalizes empty, root, and repo subpath values', () => {
  assert.equal(normalizeViteBasePath(undefined), '/');
  assert.equal(normalizeViteBasePath(''), '/');
  assert.equal(normalizeViteBasePath('/'), '/');
  assert.equal(normalizeViteBasePath('/my-repo'), '/my-repo/');
  assert.equal(normalizeViteBasePath('my-repo/'), '/my-repo/');
  assert.equal(normalizeViteBasePath('/my-repo/'), '/my-repo/');
});

test('normalizeApiBaseUrl validates HTTP(S) URLs and strips trailing slashes', () => {
  assert.equal(
    normalizeApiBaseUrl('https://sounddrop-bot.onrender.com/'),
    'https://sounddrop-bot.onrender.com'
  );
  assert.equal(
    normalizeApiBaseUrl('  https://api.example.com/sub/  '),
    'https://api.example.com/sub'
  );
  assert.equal(normalizeApiBaseUrl('javascript:alert(1)'), '');
  assert.equal(normalizeApiBaseUrl('not a url'), '');
  assert.equal(normalizeApiBaseUrl(''), '');
});

test('isStaticPagesHost detects github.io hostnames accurately', () => {
  assert.equal(isStaticPagesHost('connacri.github.io'), true);
  assert.equal(isStaticPagesHost('github.io'), true);
  assert.equal(isStaticPagesHost('sounddrop-bot.onrender.com'), false);
  assert.equal(isStaticPagesHost('localhost'), false);
});

test('resolveApiBaseUrl prioritizes stored URL, env URL, then github.io Render fallback', () => {
  assert.equal(
    resolveApiBaseUrl({
      storedApiBaseUrl: 'https://custom.onrender.com/',
      envApiBaseUrl: 'https://env.onrender.com',
      currentHostname: 'user.github.io',
    }),
    'https://custom.onrender.com'
  );

  assert.equal(
    resolveApiBaseUrl({
      storedApiBaseUrl: '',
      envApiBaseUrl: 'https://env.onrender.com/',
      currentHostname: 'user.github.io',
    }),
    'https://env.onrender.com'
  );

  assert.equal(
    resolveApiBaseUrl({
      storedApiBaseUrl: '',
      envApiBaseUrl: '',
      currentHostname: 'user.github.io',
    }),
    DEFAULT_RENDER_API_URL
  );

  assert.equal(
    resolveApiBaseUrl({
      storedApiBaseUrl: '',
      envApiBaseUrl: '',
      currentHostname: 'localhost',
    }),
    ''
  );
});

test('buildApiUrl joins normalized base URL and endpoint path cleanly', () => {
  assert.equal(
    buildApiUrl('/api/bot/status', 'https://sounddrop-bot.onrender.com/'),
    'https://sounddrop-bot.onrender.com/api/bot/status'
  );
  assert.equal(buildApiUrl('api/history', ''), '/api/history');
});
