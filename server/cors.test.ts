import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedCorsOrigin, parseAllowedCorsOrigins } from './cors.ts';

test('parseAllowedCorsOrigins parses valid origins and wildcard safely', () => {
  const parsed = parseAllowedCorsOrigins(
    'https://app.example.com/path, invalid, http://localhost:5173'
  );
  assert.equal(parsed.has('https://app.example.com'), true);
  assert.equal(parsed.has('http://localhost:5173'), true);
  assert.equal(parsed.size, 2);

  const wildcard = parseAllowedCorsOrigins('*');
  assert.equal(wildcard.has('*'), true);
});

test('isAllowedCorsOrigin permits GitHub Pages, Render, localhost, and configured origins', () => {
  assert.equal(isAllowedCorsOrigin('https://ramzi.github.io'), true);
  assert.equal(isAllowedCorsOrigin('https://sounddrop-bot.onrender.com'), true);
  assert.equal(isAllowedCorsOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedCorsOrigin('http://127.0.0.1:4173'), true);

  assert.equal(isAllowedCorsOrigin('http://ramzi.github.io'), false);
  assert.equal(isAllowedCorsOrigin('https://evil-site.example'), false);
  assert.equal(
    isAllowedCorsOrigin(
      'https://pages.mon-domaine.fr',
      'https://pages.mon-domaine.fr'
    ),
    true
  );
  assert.equal(isAllowedCorsOrigin(undefined), false);
});
