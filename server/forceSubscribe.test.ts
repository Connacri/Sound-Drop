import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildForceSubscribePrompt,
  FORCE_SUB_VERIFY_CALLBACK,
  ForceSubscribeService,
  isChatMemberAllowed,
  parseForceSubscribeConfig,
  sanitizeTelegramInviteUrl,
} from './forceSubscribe.ts';

test('isChatMemberAllowed enforces strict Telegram getChatMember status rules', () => {
  assert.equal(isChatMemberAllowed({ status: 'member' }), true);
  assert.equal(isChatMemberAllowed({ status: 'administrator' }), true);
  assert.equal(isChatMemberAllowed({ status: 'creator' }), true);
  assert.equal(
    isChatMemberAllowed({ status: 'restricted', is_member: true }),
    true
  );
  assert.equal(
    isChatMemberAllowed({ status: 'restricted', is_member: false }),
    false
  );
  assert.equal(isChatMemberAllowed({ status: 'restricted' }), false);
  assert.equal(isChatMemberAllowed({ status: 'left' }), false);
  assert.equal(isChatMemberAllowed({ status: 'kicked' }), false);
  assert.equal(isChatMemberAllowed(null), false);
});

test('parseForceSubscribeConfig and sanitizeTelegramInviteUrl handle group/channel IDs and URLs', () => {
  const disabled = parseForceSubscribeConfig({});
  assert.equal(disabled.enabled, false);

  const enabled = parseForceSubscribeConfig({
    FORCE_SUB_GROUP_ID: '@MonGroupeSoundDrop',
    FORCE_SUB_CHANNEL_ID: '-1001234567890',
    FORCE_SUB_CHANNEL_URL: 'https://t.me/+AbCdEfGhIjK',
  });
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.group?.chatId, '@MonGroupeSoundDrop');
  assert.equal(enabled.group?.inviteUrl, 'https://t.me/MonGroupeSoundDrop');
  assert.equal(enabled.channel?.chatId, '-1001234567890');
  assert.equal(enabled.channel?.inviteUrl, 'https://t.me/+AbCdEfGhIjK');

  assert.equal(
    sanitizeTelegramInviteUrl('https://evil.example.com/phish'),
    null
  );
  assert.equal(
    sanitizeTelegramInviteUrl('t.me/SoundDropChannel'),
    'https://t.me/SoundDropChannel'
  );
});

test('ForceSubscribeService requires BOTH group and channel and caches only verified checks for TTL', async () => {
  let now = 100_000;
  let apiCalls = 0;
  const service = new ForceSubscribeService({
    ttlMs: 15_000,
    nowFn: () => now,
  });

  const config = parseForceSubscribeConfig({
    FORCE_SUB_GROUP_ID: '-1001111111111',
    FORCE_SUB_GROUP_URL: 'https://t.me/group_test',
    FORCE_SUB_CHANNEL_ID: '-1002222222222',
    FORCE_SUB_CHANNEL_URL: 'https://t.me/channel_test',
  });

  // Case 1: Only group joined, channel left -> denied, and NOT cached
  const partialFetcher = async (chatId: string) => {
    apiCalls += 1;
    if (chatId === '-1001111111111') return { status: 'member' };
    return { status: 'left' };
  };
  const res1 = await service.checkUserSubscription(config, partialFetcher, 42);
  assert.equal(res1.allowed, false);
  assert.equal(res1.groupOk, true);
  assert.equal(res1.channelOk, false);
  assert.deepEqual(res1.missingTargets, ['channel']);
  assert.equal(apiCalls, 2);

  // Case 2: User immediately joins channel and clicks Verify -> instant live check passes!
  const bothFetcher = async () => {
    apiCalls += 1;
    return { status: 'member' };
  };
  const res2 = await service.checkUserSubscription(config, bothFetcher, 42, {
    bypassCache: true,
  });
  assert.equal(res2.allowed, true);
  assert.equal(res2.usedCache, false);
  assert.equal(apiCalls, 4);

  // Case 3: Next download/playlist check within 15s uses cache (0 extra API calls)
  now += 5_000;
  const res3 = await service.checkUserSubscription(config, bothFetcher, 42);
  assert.equal(res3.allowed, true);
  assert.equal(res3.usedCache, true);
  assert.equal(apiCalls, 4);

  // Case 4: After TTL expires, API is re-queried; if user was kicked, access is revoked
  now += 11_000;
  const kickedFetcher = async (chatId: string) => {
    apiCalls += 1;
    if (chatId === '-1001111111111') return { status: 'kicked' };
    return { status: 'member' };
  };
  const res4 = await service.checkUserSubscription(config, kickedFetcher, 42);
  assert.equal(res4.allowed, false);
  assert.deepEqual(res4.missingTargets, ['group']);
  assert.equal(apiCalls, 6);
});

test('ForceSubscribeService fails closed when getChatMember throws', async () => {
  const service = new ForceSubscribeService();
  const config = parseForceSubscribeConfig({
    FORCE_SUB_GROUP_ID: '-1001111111111',
    FORCE_SUB_CHANNEL_ID: '-1002222222222',
  });

  const errorFetcher = async () => {
    throw new Error('Bad Request: member list is inaccessible');
  };

  const res = await service.checkUserSubscription(config, errorFetcher, 99);
  assert.equal(res.allowed, false);
  assert.deepEqual(res.missingTargets, ['group', 'channel']);
});

test('buildForceSubscribePrompt builds required French UI and InlineKeyboard buttons', async () => {
  const service = new ForceSubscribeService();
  const config = parseForceSubscribeConfig({
    FORCE_SUB_GROUP_ID: '@SoundDropGroup',
    FORCE_SUB_CHANNEL_ID: '@SoundDropChannel',
  });

  const prompt = await buildForceSubscribePrompt(
    config,
    {
      allowed: false,
      groupOk: true,
      channelOk: false,
      missingTargets: ['channel'],
      usedCache: false,
    },
    service,
    undefined,
    { showStatusBreakdown: true }
  );

  assert.match(prompt.text, /🔒 Accès réservé aux abonnés/);
  assert.match(prompt.text, /Communauté officielle ✅/);
  assert.match(prompt.text, /Actualités et nouveautés ❌/);

  const rows = prompt.reply_markup.inline_keyboard;
  assert.equal(rows.length, 3);
  assert.equal(rows[0][0].text, 'Rejoindre notre groupe');
  assert.equal((rows[0][0] as { url?: string }).url, 'https://t.me/SoundDropGroup');
  assert.equal(rows[1][0].text, 'Rejoindre notre chaîne');
  assert.equal((rows[1][0] as { url?: string }).url, 'https://t.me/SoundDropChannel');
  assert.equal(rows[2][0].text, '✓ Vérifier mon abonnement');
  assert.equal(
    (rows[2][0] as { callback_data?: string }).callback_data,
    FORCE_SUB_VERIFY_CALLBACK
  );
});
