import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CheckoutInput, CheckoutOrigin } from "@/features/workspace/types";
import { OFFLINE_SALES_KEY, queueOfflineSale, readOfflineSales, replayOfflineSales } from "./offline-sales";

const origin: CheckoutOrigin = { cashierId: "cashier-a", branchId: "branch-a", shiftId: "shift-a" };
const input: CheckoutInput & { origin: CheckoutOrigin } = {
  idempotencyKey: "checkout-1",
  origin,
  items: [{ medicineId: "medicine", quantity: 1, expectedUnitPrice: "40.00" }],
  paymentMethod: "CASH",
  cashTendered: "20.00",
  payments: [{ method: "MPESA", amount: "20.00", reference: "MPESA123" }],
  pharmacistApproved: false,
  mpesaMode: "MANUAL",
  mpesaPhone: "",
  mpesaReference: "",
};

describe("offline sale replay", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the original shift, quoted price and tenders on replay", async () => {
    await queueOfflineSale(input);
    const submit = vi.fn().mockResolvedValue("sale");
    const currentCashier = { ...origin, shiftId: "shift-b" };

    await replayOfflineSales(() => currentCashier, submit, String);

    expect(submit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(input));
    expect(readOfflineSales()).toEqual([]);
  });

  it("holds a rejected original shift for reconciliation and keeps older entries", async () => {
    localStorage.setItem(OFFLINE_SALES_KEY, JSON.stringify([{ ...input, idempotencyKey: "legacy", origin: undefined }]));
    await queueOfflineSale(input);
    const submit = vi.fn().mockRejectedValue(new Error("The original shift is closed."));

    await replayOfflineSales(() => origin, submit, String);

    expect(submit).toHaveBeenCalledTimes(1);
    expect(readOfflineSales()).toMatchObject([
      { idempotencyKey: "legacy" },
      { origin, replayError: expect.stringContaining("original shift is closed") },
    ]);
  });

  it("does not submit under a different cashier or branch", async () => {
    await queueOfflineSale(input);
    const submit = vi.fn();
    await replayOfflineSales(() => ({ ...origin, cashierId: "cashier-b" }), submit, String);
    await replayOfflineSales(() => ({ ...origin, branchId: "branch-b" }), submit, String);

    expect(submit).not.toHaveBeenCalled();
    expect(readOfflineSales()).toHaveLength(1);
  });
});
