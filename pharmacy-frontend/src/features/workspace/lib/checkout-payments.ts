import { centsToMoney, moneyToCents } from "./money";
import type { CheckoutInput, SalePayment } from "../types";

type PaymentInput = Pick<CheckoutInput,
  "paymentMethod" | "mpesaMode" | "mpesaReference" | "cashTendered" |
  "creditAmount" | "customerId" | "payments">;

export function checkoutLineCents(unitPriceCents: number, quantity: number, discountPercent = 0) {
  const gross = unitPriceCents * quantity;
  const discountBasisPoints = Math.round(discountPercent * 100);
  return gross - Math.round(gross * discountBasisPoints / 10_000);
}

function tenderCents(amount: string | undefined, defaultCents = 0) {
  if (!amount) return defaultCents;
  return /^\d{1,12}(\.\d{1,2})?$/.test(amount) ? moneyToCents(amount) : null;
}

export function calculateCheckoutPayments(totalCents: number, input: PaymentInput):
  { error: string; cashCents?: number } |
  { error: null; payments: SalePayment[]; cashCents: number; cashTendered: string | null; changeDue: string } {
  if (totalCents <= 0) return { error: "Add a product with a positive sale total." };
  const extras = input.payments ?? [];
  const stk = input.paymentMethod === "MPESA" && input.mpesaMode === "STK";
  if (stk && extras.length) return { error: "STK Push must cover the whole sale." };

  const payments: SalePayment[] = [];
  let remaining = totalCents;
  for (const extra of extras) {
    const amount = tenderCents(extra.amount);
    if (amount === null || amount <= 0) return { error: "Enter a valid split payment amount." };
    remaining -= amount;
    payments.push({
      method: extra.method,
      amount: centsToMoney(amount),
      reference: extra.method === "MPESA" ? extra.reference?.trim().toUpperCase() || null : null,
    });
  }
  if (remaining <= 0) return { error: "Leave an amount for the primary payment." };
  if (input.paymentMethod === "CREDIT" && tenderCents(input.creditAmount, remaining) !== remaining) {
    return { error: "Credit and the other payments must equal the sale total." };
  }
  payments.unshift({
    method: input.paymentMethod,
    amount: centsToMoney(remaining),
    reference: input.paymentMethod === "MPESA" && !stk ? input.mpesaReference.trim().toUpperCase() : null,
  });

  const references = payments.filter((payment) => payment.method === "MPESA" && !stk)
    .map((payment) => payment.reference);
  if (references.some((reference) => !reference || reference.length > 100)) {
    return { error: "Enter a confirmed M-Pesa reference for each manual payment." };
  }
  if (new Set(references).size !== references.length) {
    return { error: "Use a different M-Pesa reference for each payment." };
  }
  if (payments.some((payment) => payment.method === "CREDIT") && !input.customerId) {
    return { error: "Select a customer for a credit sale." };
  }

  const cashCents = payments.filter((payment) => payment.method === "CASH")
    .reduce((sum, payment) => sum + moneyToCents(payment.amount), 0);
  const tendered = cashCents ? tenderCents(input.cashTendered, cashCents) : 0;
  if (tendered === null || tendered < cashCents) {
    return { error: "Cash tendered must cover the cash portion.", cashCents };
  }
  return {
    error: null,
    payments,
    cashCents,
    cashTendered: cashCents ? centsToMoney(tendered) : null,
    changeDue: centsToMoney(tendered - cashCents),
  };
}
