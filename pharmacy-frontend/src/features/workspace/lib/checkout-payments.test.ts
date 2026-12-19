import { describe, expect, it } from "vitest";

import { calculateCheckoutPayments, checkoutLineCents } from "./checkout-payments";

const cash = { paymentMethod: "CASH", mpesaMode: "MANUAL", mpesaReference: "" } as const;

describe("checkout tenders", () => {
  it("applies only the cash portion and returns change against it", () => {
    expect(calculateCheckoutPayments(4000, {
      ...cash, cashTendered: "25",
      payments: [{ method: "MPESA", amount: "20", reference: " mpesa123 " }],
    })).toMatchObject({
      error: null, cashTendered: "25.00", changeDue: "5.00",
      payments: [
        { method: "CASH", amount: "20.00", reference: null },
        { method: "MPESA", amount: "20.00", reference: "MPESA123" },
      ],
    });
  });

  it("sends cash tendered when cash is the secondary payment", () => {
    expect(calculateCheckoutPayments(4000, {
      ...cash, paymentMethod: "MPESA", mpesaReference: "MPESA123", cashTendered: "30",
      payments: [{ method: "CASH", amount: "20" }],
    })).toMatchObject({ error: null, cashTendered: "30.00", changeDue: "10.00" });
  });

  it("requires a reference for a manual M-Pesa portion and disallows an STK split", () => {
    expect(calculateCheckoutPayments(4000, {
      ...cash, payments: [{ method: "MPESA", amount: "20" }],
    }).error).toMatch(/reference/i);
    expect(calculateCheckoutPayments(4000, {
      ...cash, paymentMethod: "MPESA", mpesaMode: "STK",
      payments: [{ method: "CASH", amount: "20" }],
    }).error).toMatch(/STK/);
  });

  it("keeps the amount on credit equal to the unpaid portion", () => {
    const input = { ...cash, paymentMethod: "CREDIT", customerId: "customer",
      payments: [{ method: "CASH", amount: "20" }] } as const;
    expect(calculateCheckoutPayments(4000, { ...input, payments: [...input.payments], creditAmount: "20" }).error).toBeNull();
    expect(calculateCheckoutPayments(4000, { ...input, payments: [...input.payments], creditAmount: "10" }).error).toMatch(/credit/i);
  });

  it("rounds the discount before subtracting it, like the API", () => {
    expect(checkoutLineCents(5, 1, 10)).toBe(4);
  });
});
