/**
 * app/api/razorpay/webhook/route.ts
 *
 * Razorpay webhook — keeps user_subscriptions and users.premium_user in
 * sync. Configure in the Razorpay dashboard (Settings → Webhooks), with
 * the same secret as RAZORPAY_WEBHOOK_SECRET, and
 * events: subscription.authenticated (starts the trial),
 * subscription.activated, subscription.charged,
 * subscription.pending, subscription.halted, subscription.cancelled,
 * subscription.completed, subscription.updated.
 */

import crypto from "crypto";
import {
  syncRazorpaySubscription,
  type RazorpaySubscriptionEntity,
} from "@/lib/razorpay-subscription";
import { logger } from "@/lib/logger";

export async function POST(request: Request) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    logger.error("[Razorpay] RAZORPAY_WEBHOOK_SECRET is not configured");
    return Response.json({ error: "Webhook not configured" }, { status: 500 });
  }

  const signature = request.headers.get("x-razorpay-signature");
  if (!signature) {
    return Response.json({ error: "Missing signature" }, { status: 400 });
  }

  const payload = await request.text();
  const expected = crypto
    .createHmac("sha256", webhookSecret)
    .update(payload)
    .digest("hex");

  const valid =
    signature.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  if (!valid) {
    logger.error("[Razorpay] Webhook signature verification failed");
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }

  let event: {
    event: string;
    payload?: { subscription?: { entity?: RazorpaySubscriptionEntity } };
  };
  try {
    event = JSON.parse(payload);
  } catch {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }

  logger.info(`[Razorpay] Webhook received: ${event.event}`);

  try {
    if (event.event.startsWith("subscription.")) {
      const entity = event.payload?.subscription?.entity;
      if (entity) {
        await syncRazorpaySubscription(entity);
      } else {
        logger.warn(`[Razorpay] ${event.event} without subscription entity`);
      }
    } else {
      logger.debug(`[Razorpay] Ignoring event type ${event.event}`);
    }

    return Response.json({ received: true });
  } catch (error: any) {
    logger.error(`[Razorpay] Error handling webhook ${event.event}:`, error);
    // Non-2xx so Razorpay retries
    return Response.json({ error: "Webhook handler failed" }, { status: 500 });
  }
}
