import { NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import { verifyWhoopWebhookSignature } from '@/lib/whoop/client';

export async function POST(request: Request) {
  const startedAt = performance.now();
  const rawBody = await request.text();
  const signature = request.headers.get('x-whoop-signature');
  const timestamp = request.headers.get('x-whoop-signature-timestamp');

  const valid = verifyWhoopWebhookSignature(rawBody, timestamp, signature);
  if (!valid) {
    metric('whoop.webhook.received', 1, { outcome: 'invalid_signature' });
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let eventType = 'unknown';
  try {
    const parsed = JSON.parse(rawBody) as { type?: string };
    if (typeof parsed.type === 'string') {
      eventType = parsed.type.slice(0, 48);
    }
  } catch {
    // Non-JSON payload still verified
  }

  metric('whoop.webhook.received', 1, { outcome: 'verified', event_type: eventType });
  metric('whoop.webhook.duration_ms', performance.now() - startedAt);
  return NextResponse.json({ received: true, eventType });
}
