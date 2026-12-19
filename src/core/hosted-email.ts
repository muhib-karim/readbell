import { hmacSha256Hex } from './crypto.js';
import type { EmailTransport } from './email-transport.js';
import type { D1Adapter } from '../db/d1.js';

const MS_PER_DAY = 86_400_000;
const LIMIT_MESSAGE = 'Hosted email limit reached. Try again after midnight UTC.';

// Keep the UTC-day budget below Resend's free 100/day and 3,000/month,
// even in a 31-day month. Reserve an independent budget for new recipients.
export function boundHostedEmailTransport(
  transport: EmailTransport,
  storage: Pick<D1Adapter, 'reserveHostedQuota'>,
  secret: string,
): EmailTransport {
  return {
    provider: transport.provider,
    async send(message) {
      const verification = message.purpose === 'verification';
      const day = Math.floor(Date.now() / MS_PER_DAY);
      const bucket = verification ? 'verify' : 'alert';
      let recipient = message.to.toLowerCase();
      const [local, domain] = recipient.split('@');
      if (domain === 'gmail.com' || domain === 'googlemail.com') {
        recipient = `${local!.split('+')[0]!.replaceAll('.', '')}@gmail.com`;
      }
      try {
        // Store only a keyed digest in quota rows, not the address.
        const id = await hmacSha256Hex(secret, `hosted-email:${recipient}`);
        if (!(await storage.reserveHostedQuota(`email:${bucket}:recipient:${id}`, day, verification ? 2 : 10)) ||
            !(await storage.reserveHostedQuota(`email:${bucket}:global`, day, verification ? 10 : 80))) {
          return { ok: false, status: 429, error: LIMIT_MESSAGE };
        }
      } catch {
        return { ok: false, status: 503, error: 'Hosted email is temporarily unavailable.' };
      }
      return transport.send(message);
    },
  };
}
