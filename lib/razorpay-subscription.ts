/**
 * lib/razorpay-subscription.ts
 *
 * Turns a Razorpay subscription into the record we store, including how long
 * the user has access, and keeps each user on a single subscription.
 */

import {
  getSubscriptionByProviderId,
  getUserSubscription,
  upsertUserSubscription,
} from "@/lib/db-queries";
import { getRazorpay } from "@/lib/razorpay";
import { logger } from "@/lib/logger";

export interface RazorpaySubscriptionEntity {
  id: string;
  customer_id: string | null;
  status: string; // created | authenticated | active | pending | halted | cancelled | completed | expired
  created_at: number;
  start_at: number | null; // first charge; for a trial, when the trial ends
  current_start: number | null; // null until the first charge
  current_end: number | null; // null until the first charge
  end_at: number | null; // end of the whole subscription, years away; not an access date
  notes: Record<string, string> | string[];
}

/** Map Razorpay subscription statuses onto our normalized set */
function normalizeStatus(status: string): string {
  switch (status) {
    case "active":
    case "authenticated":
      return "active";
    case "pending":
    case "halted":
      return "past_due";
    case "cancelled":
    case "completed":
    case "expired":
      return "canceled";
    default:
      return status; // created, paused, ...
  }
}

const toDate = (seconds: number | null) =>
  seconds ? new Date(seconds * 1000) : null;

export function toSubscriptionRecord(
  entity: RazorpaySubscriptionEntity,
  userId: string
) {
  const notes = Array.isArray(entity.notes) ? {} : entity.notes || {};
  const status = normalizeStatus(entity.status);
  // A trial has no billing period yet: it runs from sign-up to the first charge
  const periodStart = toDate(entity.current_start ?? entity.created_at);
  const periodEnd = toDate(entity.current_end ?? entity.start_at);

  return {
    user_id: userId,
    provider: "razorpay",
    provider_customer_id: entity.customer_id || "",
    provider_subscription_id: entity.id,
    // A canceled subscription keeps access until its period runs out
    status:
      status === "canceled" && periodEnd && periodEnd > new Date()
        ? "active"
        : status,
    plan: notes.plan === "elite" ? "elite" : "pro",
    current_period_start: periodStart,
    current_period_end: periodEnd,
    cancel_at_period_end: entity.status === "cancelled",
  };
}

/** Statuses in which Razorpay has already stopped charging for good */
const ENDED_STATUSES = ["cancelled", "completed", "expired"];

/**
 * Handle an event for a different subscription than the one on record.
 * Returns true if the user has moved to it and it should be stored.
 *
 * The old subscription is canceled only once the new one gives access, so
 * abandoning a checkout costs the user nothing. It is canceled before the new
 * one is stored: if that fails, Razorpay resends the event and we try again.
 */
async function switchSubscription(
  currentId: string,
  entity: RazorpaySubscriptionEntity,
  record: ReturnType<typeof toSubscriptionRecord>
): Promise<boolean> {
  const { subscriptions } = getRazorpay();
  const current = await subscriptions.fetch(currentId);

  // Late event from a subscription the user has already moved away from
  if (entity.created_at < current.created_at) return false;

  const givesAccess =
    record.status === "active" &&
    !record.cancel_at_period_end &&
    !!record.current_period_end &&
    record.current_period_end > new Date();
  if (!givesAccess) return false;

  if (!ENDED_STATUSES.includes(current.status)) {
    await subscriptions.cancel(currentId, false);
    logger.info(`[Razorpay] Canceled ${currentId}, replaced by ${entity.id}`);
  }
  return true;
}

/** Store the state of a subscription that Razorpay sent us */
export async function syncRazorpaySubscription(entity: RazorpaySubscriptionEntity) {
  const notes = Array.isArray(entity.notes) ? {} : entity.notes || {};
  const userId =
    notes.userId || (await getSubscriptionByProviderId(entity.id))?.user_id;

  if (!userId) {
    logger.error(
      `[Razorpay] Cannot sync subscription ${entity.id}: no userId in notes or DB`
    );
    return;
  }

  const record = toSubscriptionRecord(entity, userId);
  const existing = await getUserSubscription(userId);

  if (
    existing?.provider === "razorpay" &&
    existing.provider_subscription_id !== entity.id &&
    !(await switchSubscription(existing.provider_subscription_id, entity, record))
  ) {
    logger.info(`[Razorpay] Ignored ${entity.status} event for ${entity.id}`);
    return;
  }

  await upsertUserSubscription(record);

  logger.info(`[Razorpay] Synced subscription for user ${userId}`, {
    subscriptionId: entity.id,
    rawStatus: entity.status,
    periodEnd: record.current_period_end?.toISOString() ?? null,
  });
}
