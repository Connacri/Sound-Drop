import { InlineKeyboard } from 'grammy';

export type ForceSubTargetKind = 'group' | 'channel';

export interface ForceSubTargetConfig {
  kind: ForceSubTargetKind;
  chatId: string;
  inviteUrl: string | null;
  label: string;
  subtitle: string;
  buttonText: string;
}

export interface ForceSubscribeConfig {
  enabled: boolean;
  group: ForceSubTargetConfig | null;
  channel: ForceSubTargetConfig | null;
}

export interface ChatMemberLike {
  status: string;
  is_member?: boolean;
}

export interface SubscriptionCheckResult {
  allowed: boolean;
  groupOk: boolean;
  channelOk: boolean;
  missingTargets: ForceSubTargetKind[];
  usedCache: boolean;
}

export type ChatMemberFetcher = (
  chatId: string,
  userId: number
) => Promise<ChatMemberLike>;

export type ChatInviteUrlFetcher = (chatId: string) => Promise<string | null>;

export const FORCE_SUB_VERIFY_CALLBACK = 'force_sub_verify';
const ALLOWED_STATUSES = new Set(['member', 'administrator', 'creator']);
const MAX_CACHE_ENTRIES = 1000;

export function isChatMemberAllowed(
  member: ChatMemberLike | null | undefined
): boolean {
  if (!member || typeof member.status !== 'string') {
    return false;
  }
  if (ALLOWED_STATUSES.has(member.status)) {
    return true;
  }
  if (member.status === 'restricted') {
    return member.is_member === true;
  }
  return false;
}

export function sanitizeTelegramInviteUrl(
  rawUrl?: string | null,
  fallbackChatId?: string | null
): string | null {
  const trimmed = rawUrl?.trim();
  if (trimmed) {
    if (trimmed.startsWith('tg://')) {
      return trimmed;
    }
    try {
      const normalizedRaw = trimmed.startsWith('t.me/')
        ? `https://${trimmed}`
        : trimmed;
      const parsed = new URL(normalizedRaw);
      const host = parsed.hostname.toLowerCase();
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        (host === 't.me' || host === 'telegram.me' || host === 'telegram.dog')
      ) {
        parsed.protocol = 'https:';
        return parsed.toString();
      }
    } catch {
      // Ignore malformed URL and fall back to @username check
    }
  }

  const chat = fallbackChatId?.trim();
  if (chat && /^@[A-Za-z0-9_]{3,64}$/.test(chat)) {
    return `https://t.me/${chat.slice(1)}`;
  }

  return null;
}

function normalizeChatId(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (/^-?\d{5,20}$/.test(trimmed)) return trimmed;
  if (/^@[A-Za-z0-9_]{3,64}$/.test(trimmed)) return trimmed;
  if (trimmed.startsWith('https://t.me/') || trimmed.startsWith('t.me/')) {
    try {
      const parsed = new URL(
        trimmed.startsWith('t.me/') ? `https://${trimmed}` : trimmed
      );
      const segment = parsed.pathname.split('/').filter(Boolean)[0];
      if (segment && /^[A-Za-z0-9_]{3,64}$/.test(segment)) {
        return `@${segment}`;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function parseForceSubscribeConfig(
  env: Record<string, string | undefined> = process.env
): ForceSubscribeConfig {
  const groupId = normalizeChatId(env.FORCE_SUB_GROUP_ID);
  const channelId = normalizeChatId(env.FORCE_SUB_CHANNEL_ID);

  const group: ForceSubTargetConfig | null = groupId
    ? {
        kind: 'group',
        chatId: groupId,
        inviteUrl: sanitizeTelegramInviteUrl(env.FORCE_SUB_GROUP_URL, groupId),
        label: 'Groupe Telegram',
        subtitle: 'Communauté officielle',
        buttonText: 'Rejoindre notre groupe',
      }
    : null;

  const channel: ForceSubTargetConfig | null = channelId
    ? {
        kind: 'channel',
        chatId: channelId,
        inviteUrl: sanitizeTelegramInviteUrl(
          env.FORCE_SUB_CHANNEL_URL,
          channelId
        ),
        label: 'Channel Telegram',
        subtitle: 'Actualités et nouveautés',
        buttonText: 'Rejoindre notre chaîne',
      }
    : null;

  return {
    enabled: Boolean(group || channel),
    group,
    channel,
  };
}

export class ForceSubscribeService {
  private readonly cache = new Map<number, number>();
  private readonly inviteLinkCache = new Map<string, string>();
  private readonly ttlMs: number;
  private readonly nowFn: () => number;

  constructor(options: { ttlMs?: number; nowFn?: () => number } = {}) {
    this.ttlMs = options.ttlMs ?? 15_000;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  clearUserCache(userId: number): void {
    this.cache.delete(userId);
  }

  clearAll(): void {
    this.cache.clear();
    this.inviteLinkCache.clear();
  }

  async resolveInviteUrl(
    target: ForceSubTargetConfig,
    inviteFetcher?: ChatInviteUrlFetcher
  ): Promise<string | null> {
    if (target.inviteUrl) return target.inviteUrl;
    const cached = this.inviteLinkCache.get(target.chatId);
    if (cached) return cached;
    if (!inviteFetcher) return null;

    try {
      const fetched = await inviteFetcher(target.chatId);
      const clean = sanitizeTelegramInviteUrl(fetched, target.chatId);
      if (clean) {
        this.inviteLinkCache.set(target.chatId, clean);
      }
      return clean;
    } catch {
      return null;
    }
  }

  async checkUserSubscription(
    config: ForceSubscribeConfig,
    fetcher: ChatMemberFetcher,
    userId: number,
    options: { bypassCache?: boolean } = {}
  ): Promise<SubscriptionCheckResult> {
    if (!config.enabled) {
      return {
        allowed: true,
        groupOk: true,
        channelOk: true,
        missingTargets: [],
        usedCache: false,
      };
    }

    const now = this.nowFn();
    if (!options.bypassCache) {
      const expiresAt = this.cache.get(userId);
      if (typeof expiresAt === 'number' && expiresAt > now) {
        return {
          allowed: true,
          groupOk: true,
          channelOk: true,
          missingTargets: [],
          usedCache: true,
        };
      }
      if (typeof expiresAt === 'number') {
        this.cache.delete(userId);
      }
    }

    const checkTarget = async (
      target: ForceSubTargetConfig | null
    ): Promise<boolean> => {
      if (!target) return true;
      try {
        const member = await fetcher(target.chatId, userId);
        return isChatMemberAllowed(member);
      } catch {
        // Fail closed if Telegram rejects or the bot lacks admin rights
        return false;
      }
    };

    const [groupOk, channelOk] = await Promise.all([
      checkTarget(config.group),
      checkTarget(config.channel),
    ]);

    const missingTargets: ForceSubTargetKind[] = [];
    if (config.group && !groupOk) missingTargets.push('group');
    if (config.channel && !channelOk) missingTargets.push('channel');

    const allowed = groupOk && channelOk;
    if (allowed) {
      this.cache.set(userId, now + this.ttlMs);
      while (this.cache.size > MAX_CACHE_ENTRIES) {
        const oldestKey = this.cache.keys().next().value;
        if (typeof oldestKey !== 'number') break;
        this.cache.delete(oldestKey);
      }
    } else {
      this.cache.delete(userId);
    }

    return {
      allowed,
      groupOk,
      channelOk,
      missingTargets,
      usedCache: false,
    };
  }
}

export async function buildForceSubscribePrompt(
  config: ForceSubscribeConfig,
  checkResult: SubscriptionCheckResult,
  service: ForceSubscribeService,
  inviteFetcher?: ChatInviteUrlFetcher,
  options: { showStatusBreakdown?: boolean } = {}
): Promise<{ text: string; reply_markup: InlineKeyboard }> {
  const hasGroup = Boolean(config.group);
  const hasChannel = Boolean(config.channel);

  const [groupUrl, channelUrl] = await Promise.all([
    config.group ? service.resolveInviteUrl(config.group, inviteFetcher) : null,
    config.channel
      ? service.resolveInviteUrl(config.channel, inviteFetcher)
      : null,
  ]);

  const requirementSentence =
    hasGroup && hasChannel
      ? 'Pour utiliser le Downloader, vous devez rejoindre notre groupe et notre chaîne Telegram.'
      : hasGroup
        ? 'Pour utiliser le Downloader, vous devez rejoindre notre groupe Telegram.'
        : 'Pour utiliser le Downloader, vous devez rejoindre notre chaîne Telegram.';

  const lines: string[] = [
    '🔒 Accès réservé aux abonnés',
    '',
    requirementSentence,
    '',
  ];

  if (config.group) {
    const statusMark = options.showStatusBreakdown
      ? checkResult.groupOk
        ? ' ✅'
        : ' ❌'
      : '';
    lines.push(
      `• ${config.group.buttonText} — ${config.group.subtitle}${statusMark}`
    );
  }
  if (config.channel) {
    const statusMark = options.showStatusBreakdown
      ? checkResult.channelOk
        ? ' ✅'
        : ' ❌'
      : '';
    lines.push(
      `• ${config.channel.buttonText} — ${config.channel.subtitle}${statusMark}`
    );
  }

  lines.push('');
  lines.push(
    hasGroup && hasChannel
      ? 'L’accès est accordé uniquement lorsque les deux abonnements sont confirmés.'
      : 'L’accès est accordé uniquement lorsque votre abonnement est confirmé.'
  );

  const keyboard = new InlineKeyboard();
  if (config.group && groupUrl) {
    keyboard.url(config.group.buttonText, groupUrl).row();
  }
  if (config.channel && channelUrl) {
    keyboard.url(config.channel.buttonText, channelUrl).row();
  }
  keyboard.text('✓ Vérifier mon abonnement', FORCE_SUB_VERIFY_CALLBACK);

  return {
    text: lines.join('\n'),
    reply_markup: keyboard,
  };
}
