import crypto from 'node:crypto';

export function resolveWebhookBaseUrl(env: {
  TELEGRAM_WEBHOOK_URL?: string;
  RENDER_EXTERNAL_URL?: string;
  TELEGRAM_MODE?: string;
}): string | null {
  if (env.TELEGRAM_MODE?.trim().toLowerCase() === 'polling') {
    return null;
  }

  const candidate =
    env.TELEGRAM_WEBHOOK_URL?.trim() || env.RENDER_EXTERNAL_URL?.trim() || '';
  if (!candidate) return null;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return null;
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function resolveWebAppUrl(env: {
  TELEGRAM_WEBAPP_URL?: string;
  TELEGRAM_WEBHOOK_URL?: string;
  RENDER_EXTERNAL_URL?: string;
}): string | null {
  const candidates = [
    env.TELEGRAM_WEBAPP_URL?.trim(),
    env.TELEGRAM_WEBHOOK_URL?.trim(),
    env.RENDER_EXTERNAL_URL?.trim(),
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'https:') continue;
      parsed.pathname = parsed.pathname.replace(/\/+$/, '');
      parsed.search = '';
      parsed.hash = '';
      return parsed.toString().replace(/\/+$/, '');
    } catch {
      // Try next candidate
    }
  }
  return null;
}

const TELEGRAM_SAFE_SECRET_REGEX = /^[A-Za-z0-9_-]{8,256}$/;

export function deriveWebhookSecret(
  botToken: string,
  configuredSecret?: string
): string {
  const manual = configuredSecret?.trim();
  if (manual && TELEGRAM_SAFE_SECRET_REGEX.test(manual)) {
    return manual;
  }
  return crypto
    .createHmac('sha256', botToken)
    .update(manual ? `custom:${manual}` : 'sounddrop-telegram-webhook-v1')
    .digest('hex');
}

export function isValidWebhookSecretHeader(
  receivedHeader: string | undefined,
  expectedSecret: string
): boolean {
  if (!receivedHeader || !expectedSecret) return false;
  const receivedBuf = Buffer.from(receivedHeader, 'utf8');
  const expectedBuf = Buffer.from(expectedSecret, 'utf8');
  if (receivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

export class UpdateDeduplicator {
  private readonly seen = new Set<number>();
  private readonly queue: number[] = [];
  private readonly maxSize: number;

  constructor(maxSize = 300) {
    this.maxSize = maxSize;
  }

  hasSeenOrMark(updateId: unknown): boolean {
    if (typeof updateId !== 'number' || !Number.isInteger(updateId)) {
      return false;
    }
    if (this.seen.has(updateId)) {
      return true;
    }
    this.seen.add(updateId);
    this.queue.push(updateId);
    if (this.queue.length > this.maxSize) {
      const oldest = this.queue.shift();
      if (oldest !== undefined) {
        this.seen.delete(oldest);
      }
    }
    return false;
  }
}
