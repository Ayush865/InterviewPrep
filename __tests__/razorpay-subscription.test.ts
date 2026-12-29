import {
  syncRazorpaySubscription,
  toSubscriptionRecord,
  type RazorpaySubscriptionEntity,
} from "@/lib/razorpay-subscription";
import { createProCheckout, manageSubscription } from "@/lib/billing";
import { getUserSubscription, upsertUserSubscription } from "@/lib/db-queries";

const fetchSubscription = jest.fn();
const cancelSubscription = jest.fn();

jest.mock("@/lib/razorpay", () => ({
  getRazorpay: () => ({
    subscriptions: {
      fetch: (...args: unknown[]) => fetchSubscription(...args),
      cancel: (...args: unknown[]) => cancelSubscription(...args),
    },
  }),
  getPlanId: jest.fn(),
}));
jest.mock("@/lib/stripe", () => ({ getStripe: jest.fn(), getBaseUrl: jest.fn() }));
jest.mock("@/lib/db-queries", () => ({
  getUserSubscription: jest.fn(),
  getSubscriptionByProviderId: jest.fn(),
  upsertUserSubscription: jest.fn(),
}));

const DAY = 24 * 60 * 60;
const now = Math.floor(Date.now() / 1000);

/** A subscription whose 7-day trial began just now */
const trial: RazorpaySubscriptionEntity = {
  id: "sub_1",
  customer_id: "cust_1",
  status: "authenticated",
  created_at: now,
  start_at: now + 7 * DAY,
  current_start: null,
  current_end: null,
  end_at: now + 3650 * DAY,
  notes: { userId: "user_1", plan: "pro" },
};

describe("toSubscriptionRecord", () => {
  it("gives a trial access from today until the first charge", () => {
    const record = toSubscriptionRecord(trial, "user_1");
    expect(record.status).toBe("active");
    expect(record.current_period_start).toEqual(new Date(now * 1000));
    expect(record.current_period_end).toEqual(new Date((now + 7 * DAY) * 1000));
  });

  it("ends a canceled trial when the trial ends, not years later", () => {
    const record = toSubscriptionRecord({ ...trial, status: "cancelled" }, "user_1");
    expect(record.cancel_at_period_end).toBe(true);
    expect(record.current_period_end).toEqual(new Date((now + 7 * DAY) * 1000));
  });

  it("uses the billing period once charges have started", () => {
    const record = toSubscriptionRecord(
      { ...trial, status: "active", current_start: now, current_end: now + 30 * DAY },
      "user_1"
    );
    expect(record.current_period_end).toEqual(new Date((now + 30 * DAY) * 1000));
  });

  it("gives no access once a canceled subscription's period is over", () => {
    const record = toSubscriptionRecord(
      { ...trial, status: "cancelled", current_start: now - 30 * DAY, current_end: now - 1 },
      "user_1"
    );
    expect(record.status).toBe("canceled");
  });

  it("gives no access before checkout is completed", () => {
    expect(toSubscriptionRecord({ ...trial, status: "created" }, "user_1").status).toBe("created");
  });
});

describe("canceling a Razorpay subscription", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getUserSubscription as jest.Mock).mockResolvedValue({
      user_id: "user_1",
      provider: "razorpay",
      provider_customer_id: "cust_1",
      provider_subscription_id: "sub_1",
      status: "active",
      plan: "pro",
      current_period_start: new Date(),
      current_period_end: new Date(Date.now() + DAY * 1000),
      cancel_at_period_end: false,
    });
  });

  // Razorpay rejects a cycle-end cancellation until the first charge
  it("cancels a trial immediately", async () => {
    fetchSubscription.mockResolvedValue({ status: "authenticated" });
    const result = await manageSubscription("user_1");
    expect(cancelSubscription).toHaveBeenCalledWith("sub_1", false);
    expect(result.message).toMatch(/won't be charged/);
  });

  it("cancels a paying subscription at the end of its period", async () => {
    fetchSubscription.mockResolvedValue({ status: "active" });
    await manageSubscription("user_1");
    expect(cancelSubscription).toHaveBeenCalledWith("sub_1", true);
  });

  it("records the cancellation straight away", async () => {
    fetchSubscription.mockResolvedValue({ status: "active" });
    await manageSubscription("user_1");
    expect(upsertUserSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: "user_1", cancel_at_period_end: true })
    );
  });
});

describe("switching plans", () => {
  const pro = {
    user_id: "user_1",
    provider: "razorpay",
    provider_customer_id: "cust_1",
    provider_subscription_id: "sub_pro",
    status: "active",
    plan: "pro",
    current_period_start: new Date(),
    current_period_end: new Date(Date.now() + 20 * DAY * 1000),
    cancel_at_period_end: false,
  };
  const elite: RazorpaySubscriptionEntity = {
    ...trial,
    id: "sub_elite",
    status: "active",
    created_at: now,
    current_start: now,
    current_end: now + 30 * DAY,
    notes: { userId: "user_1", plan: "elite" },
  };
  const proAtRazorpay = { id: "sub_pro", status: "active", created_at: now - 10 * DAY };

  beforeEach(() => {
    jest.resetAllMocks();
    (getUserSubscription as jest.Mock).mockResolvedValue(pro);
    fetchSubscription.mockResolvedValue(proAtRazorpay);
  });

  it("cancels the old subscription at once when the new one is paid", async () => {
    await syncRazorpaySubscription(elite);
    expect(cancelSubscription).toHaveBeenCalledTimes(1);
    expect(cancelSubscription).toHaveBeenCalledWith("sub_pro", false);
    expect(upsertUserSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ provider_subscription_id: "sub_elite", plan: "elite" })
    );
  });

  it("keeps the old subscription while the new one is unpaid", async () => {
    await syncRazorpaySubscription({ ...elite, status: "pending" });
    expect(cancelSubscription).not.toHaveBeenCalled();
    expect(upsertUserSubscription).not.toHaveBeenCalled();
  });

  it("ignores late events from the old subscription", async () => {
    (getUserSubscription as jest.Mock).mockResolvedValue({
      ...pro,
      provider_subscription_id: "sub_elite",
      plan: "elite",
    });
    fetchSubscription.mockResolvedValue({ id: "sub_elite", status: "active", created_at: now });
    for (const status of ["active", "cancelled"]) {
      await syncRazorpaySubscription({ ...elite, id: "sub_pro", status, created_at: now - 10 * DAY });
    }
    expect(cancelSubscription).not.toHaveBeenCalled();
    expect(upsertUserSubscription).not.toHaveBeenCalled();
  });

  it("does not cancel an old subscription that has already ended", async () => {
    fetchSubscription.mockResolvedValue({ ...proAtRazorpay, status: "cancelled" });
    await syncRazorpaySubscription(elite);
    expect(cancelSubscription).not.toHaveBeenCalled();
    expect(upsertUserSubscription).toHaveBeenCalled();
  });

  it("does not record the switch if the old one can't be canceled, so Razorpay retries", async () => {
    cancelSubscription.mockRejectedValue({ statusCode: 502 });
    await expect(syncRazorpaySubscription(elite)).rejects.toBeDefined();
    expect(upsertUserSubscription).not.toHaveBeenCalled();
  });

  it("cancels nothing on an ordinary renewal", async () => {
    await syncRazorpaySubscription({ ...elite, id: "sub_pro" });
    expect(cancelSubscription).not.toHaveBeenCalled();
    expect(upsertUserSubscription).toHaveBeenCalled();
  });

  it("does not cancel the plan of someone who tries to buy it again", async () => {
    await expect(createProCheckout("user_1", undefined, "pro")).rejects.toThrow(/already/);
    expect(cancelSubscription).not.toHaveBeenCalled();
  });
});
